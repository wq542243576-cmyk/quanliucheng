import express, { type ErrorRequestHandler, type Response } from 'express'
import { fileURLToPath } from 'node:url'
import * as v from 'valibot'
import {
  channels,
  configured,
  platforms,
  type Channel,
  type Integration,
  type Platform,
} from '../shared/types.js'
import { openStore } from './config/store.js'
import { issue, valid, verify, mask, merge } from './utils/security.js'
import { closeProxy, Problem } from './utils/http.js'
import { parseLinks } from './utils/parser.js'
import { Aggregator } from './services/search/aggregator.js'
import { TaskManager } from './services/tasks/manager.js'

const string = (max: number) => v.pipe(v.string(), v.maxLength(max))
function parse<T>(schema: v.GenericSchema<unknown, T>, input: unknown): T {
  const result = v.safeParse(schema, input)
  if (!result.success) throw new Problem('请求参数无效')
  return result.output
}
const pathSchema = v.pipe(string(2048), v.startsWith('/'))
const openlistTool = v.optional(string(80))
const transfer = v.object({
  url: string(8192),
  title: v.optional(string(300), ''),
  code: v.optional(string(32)),
  channel: v.picklist(Object.keys(channels) as Channel[]),
  openlistTool,
  target: v.optional(string(2048), ''),
  refreshPath: v.optional(pathSchema, '/'),
  refresh: v.optional(v.boolean(), false),
  scan: v.optional(v.boolean(), false),
})
const search = v.object({
  query: v.pipe(string(150), v.trim(), v.nonEmpty()),
  type: v.optional(v.picklist(['all', 'drive', 'magnet'])),
  platform: v.optional(v.picklist(Object.keys(platforms) as Platform[])),
  sort: v.optional(v.picklist(['relevance', 'size', 'seeders', 'time'])),
  refresh: v.optional(v.boolean()),
})

export async function createApp(options: { dir?: string; interval?: number; password?: string } = {}) {
  const store = await openStore(options.dir, options.password)
  const manager = new TaskManager(store, options.interval)
  const aggregator = new Aggregator()
  const app = express()
  app.disable('x-powered-by')
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    })
    next()
  })
  const api = express.Router()
  app.use('/api', api)
  api.use(express.json({ limit: '256kb' }))
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      (!req.get('content-type')?.toLowerCase().includes('application/json') ||
        req.get('sec-fetch-site') === 'cross-site')
    ) {
      throw new Problem('只接受同站 JSON 请求', 403)
    }
    next()
  })
  api.get('/health', (_req, res) =>
    res.json({
      status: 'ok',
      uptime: Math.floor(process.uptime()),
      rssMB: Math.round(process.memoryUsage.rss() / 104857.6) / 10,
      version: '1.0.0',
    })
  )
  const cookie = (res: Response, key: string) => {
    const token = key ? issue(key) : ''
    res.cookie('panflow', token, {
      httpOnly: true,
      sameSite: 'strict',
      maxAge: key ? 604800000 : 0,
      path: '/',
      secure: process.env.SECURE_COOKIE === 'true',
    })
    return token
  }
  let attempts = 0,
    windowStart = 0
  api.post('/login', (req, res) => {
    if (Date.now() - windowStart > 60000) {
      attempts = 0
      windowStart = Date.now()
    }
    if (++attempts > 10) throw new Problem('登录尝试过多，请稍后再试', 429)
    const key = store.settings.value.password
    if (key && !verify(parse(string(16384), req.body?.password), key))
      throw new Problem('面板密码错误', 401)
    attempts = 0
    res.json({ token: cookie(res, key) })
  })
  api.post('/logout', (_req, res) => {
    cookie(res, '')
    res.json({ ok: true })
  })
  api.use((req, _res, next) => {
    const key = store.settings.value.password
    const token =
      req.get('authorization')?.replace(/^Bearer /i, '') ||
      req.headers.cookie?.match(/(?:^|;\s*)panflow=([^;]+)/)?.[1]
    if (key && !valid(token || '', key)) throw new Problem('请登录面板', 401)
    next()
  })
  api.get('/settings', (_req, res) => res.json(mask(store.settings.value)))
  api.put('/settings', async (req, res) => {
    const next = await store.settings.update((old) => merge(old, req.body))
    manager.reload()
    aggregator.clear()
    cookie(res, next.password)
    res.json(mask(next))
  })
  api.post('/parse', (req, res) => {
    const results = parseLinks(parse(string(32768), req.body?.text || req.body?.url))
    if (!results.length) throw new Problem('未识别到有效的分享链接或磁力链接')
    res.json(results[0])
  })
  api.get('/history', (_req, res) => res.json(store.history.value))
  api.delete('/history', async (_req, res) => res.json(await store.history.update(() => [])))
  api.post('/search', async (req, res) => {
    const filter = parse(search, req.body)
    await store.history.update((old) =>
      old[0] === filter.query ? old : [filter.query, ...old.filter((x) => x !== filter.query)].slice(0, 20)
    )
    res.json(await aggregator.search(filter.query, store.settings.value.search, filter))
  })
  api.post('/test/source/:id', async (req, res) => {
    const config = store.settings.value.search
    const source = config.sources.find((s) => s.id === req.params.id)
    if (!source) throw new Problem('来源不存在')
    const result = await new Aggregator().search('test', {
      ...config,
      sources: [{ ...source, enabled: true }],
      cacheSeconds: 0,
    })
    if (result.sources[0].error) throw new Problem(result.sources[0].error)
    res.json({ ok: true })
  })
  api.post('/test/:name', async (req, res) => {
    const name = req.params.name as Integration
    if (!Object.hasOwn(manager.services, name) || !configured(store.settings.value, name))
      throw new Problem('请先填写并保存配置')
    await manager.services[name].test()
    res.json({ ok: true })
  })
  api.get('/openlist/list', async (req, res) => {
    const path = parse(pathSchema, req.query.path || '/')
    const refresh = req.query.refresh === 'true'
    const openlist = manager.services.openlist
    res.json(req.query.details === 'true' ? await openlist.listDetails(path, refresh) : await openlist.list(path, refresh))
  })
  api.post('/openlist/mkdir', async (req, res) => {
    await manager.services.openlist.mkdir(parse(pathSchema, req.body?.path))
    res.json({ ok: true })
  })
  api.get('/openlist/tools', async (req, res) => {
    const path = req.query.path === undefined ? undefined : parse(pathSchema, req.query.path)
    res.json(await manager.services.openlist.tools(path))
  })
  api.get('/quark/folders', async (req, res) =>
    res.json(await manager.services.quark.folders(parse(string(256), req.query.id || '0')))
  )
  api.get('/tasks', (_req, res) => res.json(store.tasks.value))
  api.post('/tasks', async (req, res) => res.status(201).json(await manager.add(parse(transfer, req.body))))
  api.post('/tasks/:id/retry', async (req, res) => {
    await manager.retry(req.params.id, parse(openlistTool, req.body?.openlistTool))
    res.json({ ok: true })
  })
  api.delete('/tasks/completed', async (_req, res) => {
    await manager.remove()
    res.json({ ok: true })
  })
  api.delete('/tasks/:id', async (req, res) => {
    await manager.remove(req.params.id)
    res.json({ ok: true })
  })
  api.use(() => {
    throw new Problem('接口不存在', 404)
  })
  const root = fileURLToPath(new URL('../web/', import.meta.url))
  app.use(express.static(root, { index: 'index.html' }))
  app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root }))
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    const known = err instanceof Problem
    const status = known ? err.status : err.status === 400 ? 400 : err.status === 413 ? 413 : 500
    res
      .status(status)
      .json({
        error: known ? err.message : status === 500 ? '服务异常，请检查数据目录' : '请求格式或大小错误',
      })
  }
  app.use(errors)
  return {
    app,
    store,
    manager,
    async close() {
      await manager.close()
      await store.flush()
      await closeProxy()
    },
  }
}
