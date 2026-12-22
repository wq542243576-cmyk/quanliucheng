FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts ./
COPY shared ./shared
COPY server ./server
COPY web ./web
RUN npm run typecheck && npm run build

FROM node:22-alpine AS production
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/app/data PORT=3690
COPY package*.json ./
RUN apk add --no-cache su-exec \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && npm cache clean --force \
    && mkdir /app/data && chown node:node /app/data
COPY --from=build /app/dist ./dist
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
EXPOSE 3690
HEALTHCHECK --interval=45s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -T 4 -O /dev/null "http://127.0.0.1:$PORT/api/health" || exit 1
CMD ["node", "dist/server/index.js"]
