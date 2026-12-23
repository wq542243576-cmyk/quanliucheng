# PanFlow

为家庭 NAS 设计的网盘和磁力资源搜索面板。一个 Node.js 进程提供 React 界面和 REST API。网盘执行转存，OpenList、PikPak、Aria2 或 qBittorrent 负责离线下载，PanFlow 跟踪进度，并按任务设置刷新 OpenList、通知 Jellyfin 扫描。

只搜索、转存和下载有权使用的内容。搜索关键词会发给已启用的来源。粘贴直存走本地解析，提交任务时把链接交给所选服务。默认开启的第三方来源可以在系统设置中关闭。

## 在 J1900 Linux 服务器上部署

需要 Docker Engine 和 Docker Compose v2。在项目目录执行以下命令。镜像使用 `node:22-alpine`，在目标主机上构建即可选择相应的 amd64 或 arm64 架构。

```sh
cp -n .env.example .env
chmod 600 .env
# 首次启动前在 .env 中设置 PANEL_PASSWORD
nano .env
docker compose config --quiet
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:3690/api/health
```

Compose 可自动创建 `./data`。请单独挂载应用数据目录。容器以 root 启动时，入口脚本会递归将 `DATA_DIR` 的属主改为 `node:node`，随后用 `su-exec` 切换到 `node` 运行服务。以非 root 用户启动时直接运行服务，挂载目录需对该用户可写。

浏览器访问 `http://服务器局域网IP:3690`。面板能控制下载器和网盘，建议限制在可信局域网或 VPN 内。Compose 默认将端口映射到所有宿主机接口。仅通过本机反向代理访问时，可将端口映射改为 `127.0.0.1:3690:3690`。外部使用 HTTPS 时可开启 `SECURE_COOKIE=true`。

| 环境变量 | 默认值 | 作用 |
| --- | --- | --- |
| `PANFLOW_PORT` | `3690` | Compose 宿主机端口 |
| `PANEL_PASSWORD` | 空 | 仅首次创建设置文件时设置面板密码。空值允许免登录 |
| `PANSOU_URL` | `https://so.252035.xyz/api/search` | 仅首次创建设置文件时指定 PanSou 地址 |
| `PANSOU_IMAGE` | `ghcr.nju.edu.cn/fish2018/pansou:latest` | 可选的私有 PanSou 服务镜像 |
| `SECURE_COOKIE` | `false` | 为登录 Cookie 增加 Secure 属性 |
| `DATA_DIR` | `./data` | 数据目录，Compose 内固定为 `/app/data` |
| `HOST`、`PORT` | `0.0.0.0`、`3690` | Node 服务监听地址和端口 |
| `TZ` | Compose 使用 `Asia/Shanghai` | 容器时区 |

Compose 为 PanFlow 设置 256 MB 内存上限、异常自动重启和 35 秒停止宽限。空闲时任务管理器没有轮询定时器，健康检查每 45 秒访问本地 API。`/api/health` 中的 `rssMB` 按 1024² 字节计算进程驻留内存。不同系统、搜索结果体积、并发量和 V8 回收时机都会影响读数。

### 可选的私有 PanSou

在项目目录执行以下命令即可同时启动 PanFlow 和 [PanSou 后端](https://github.com/fish2018/pansou)。PanSou 的内存上限为 192 MB，仅在 Compose 内网使用 8888 端口。`ENABLED_PLUGINS` 合并了常用网盘、磁力插件和镜像默认插件，共 88 个名称。不同镜像支持的插件有所不同，实际启用列表以 `/api/health` 返回值为准。

```sh
docker compose --profile pansou up -d --build
```

在 **系统设置 → 搜索源 → PanSou** 将地址改为 `http://pansou:8888/api/search` 并保存。首次部署也可以提前在 `.env` 设置 `PANSOU_URL=http://pansou:8888/api/search`。已有 `data/settings.json` 的部署以面板设置为准。这样搜索不再经过公共 PanSou 站点，可避开该站的限流和 HTTP 400/403，实际结果仍取决于私有服务能访问的上游来源。

### 接入已有容器网络

1. 用 `docker network ls` 和 `docker inspect openlist jellyfin` 查看已有容器实际网络及别名。
2. 已有共用的自定义网络时，取消 `docker-compose.yml` 中两处 `networks` 注释，将 `media_default` 改成实际名称，再执行 `docker compose up -d`。
3. 两个服务位于不同网络时，可为 PanFlow 同时声明两个 external 网络，或在设置中使用 NAS 的内网 IP 和已映射端口。容器内的 `127.0.0.1` 指向 PanFlow 自身。
4. 同网络下可填写 `http://openlist:5244`、`http://jellyfin:8096`。使用实际服务别名和容器端口。所有测试连接均针对已保存配置。

## 打通 OpenList 和 Jellyfin

### 让 Jellyfin 看见文件

例如在 OpenList 中把云盘挂到 `/云盘`，目标目录为 `/云盘/电影`。宿主机可通过已经配置好的 WebDAV 挂载或 rclone mount 将对应内容映射为 `/mnt/cloud/电影`。将该目录只读挂载给 Jellyfin，例如 `/mnt/cloud/电影:/media/movies:ro`，在 Jellyfin 中添加文件夹 `/media/movies` 到电影媒体库。先确认 Jellyfin 容器能读到已存在的媒体。使用外部挂载时应确保挂载先于 Jellyfin 就绪，并考虑挂载端目录缓存。

| 所选通道 | 弹窗中的目标 | 完成后刷新路径 |
| --- | --- | --- |
| OpenList 离线下载 | OpenList 虚拟路径，如 `/云盘/电影` | 自动使用目标目录 |
| 夸克、阿里云盘、PikPak | 对应网盘中文件夹的 ID | 同一文件夹在 OpenList 的挂载路径 |
| Aria2、qBittorrent 直连 | 下载器容器内的目录，如 `/downloads/movies` | 可选，填写该目录在 OpenList 中的路径 |

直连本地下载器时，下载器写入的目录需要另行共享给 Jellyfin。希望文件进入云盘时，可选择 OpenList 离线下载到可写挂载，或选择 PikPak 离线。PanFlow 容器只挂载应用数据目录。

### 连接、搜索与转存

1. 在 **系统设置 → 媒体联动** 配置 OpenList 地址、Token 或用户名和密码。管理令牌从 OpenList 管理后台获取，优先使用最小所需权限的账号。账号需要能列目录、创建文件夹、发起离线下载和查看任务。添加收藏目录后保存并测试。
2. 在 OpenList 中连接离线工具，配置可用的临时目录和空间，先确认目标挂载可写。连接测试成功后可以从配置目录对应的工具列表选择 `aria2`、`qBittorrent` 等作为全局默认并保存。工具名称区分大小写，必须支持磁力链接。参见 [OpenList 离线下载指南](https://www.oplist.org/guide/advanced/offline-download) 和 [文件系统 API](https://openlistteam.github.io/docs/guide/api/fs.html)。
3. 在 Jellyfin 管理控制台的 API 密钥页面创建专用密钥，填写在 PanFlow 的 Jellyfin 设置，保存、测试，然后开启自动扫描。
4. 在 **资源搜索** 搜索一次后，即可按类别、平台、体积、做种数或时间筛选已返回的资源。已有分享链接时点击 **粘贴链接直存**，支持带 `?pwd=` 或文字提取码的链接。
5. 在弹窗选择通道。OpenList 目录选择器支持面包屑、新建文件夹和收藏。选择目标目录后可挑选可用的磁力工具，识别到光鸭挂载且原生工具可用时会预选 `GuangYaPan`。只读、查询失败或仅有 `SimpleHttp` 等无磁力工具时，弹窗会显示原因并阻止提交。挂载类型未知时可手动选工具。

**任务中心** 显示每次使用的工具、进度和联动结果。OpenList 失败任务重试时，弹窗按原目标目录重新获取工具，可更换后提交。错误详情区分登录、权限、目录、工具、提交、进度和上传，显示脱敏后的简短原因。

API 兼容旧调用。GET `/api/openlist/tools` 可传 `path`。GET `/api/openlist/list` 默认返回数组，传 `details=true` 时返回 `entries`、`provider` 和 `write`，未知的挂载类型或写权限以 `null` 表示。创建任务和重试可选传 `openlistTool`，已有任务记录无需迁移。

远端确认完成后先刷新目录，再提交 Jellyfin 扫描。徽章表示刷新请求的结果，Jellyfin 会异步完成索引。OpenList 某些版本会拆分下载和上传，PanFlow 在其报告转存状态时按路径和任务信息检查上传队列。不同版本没有统一父子任务标识，同目录并发或挂载缓存可能影响判断。若上游没有返回可跟踪的 ID，会提示在目标端确认，防止误报完成。

## 账号和下载通道

仅使用自己账号的凭据。在已登录的官方网页打开浏览器开发者工具，刷新页面，查看当前站点的网络请求或站点存储。避免将 Cookie、Token、请求截图或数据文件发给他人。

| 通道 | 凭据和目录 |
| --- | --- |
| 夸克 | 在 `pan.quark.cn` 打开文件列表，在网络面板定位对应的网盘 API 请求，复制请求头 `Cookie` 的值。目标目录填该文件夹的 `fid`，根目录为 `0`。支持分享提取码、分页列举和异步任务查询。 |
| 阿里云盘 | 在自己的阿里云盘网页会话中查看站点本地存储的登录数据或刷新授权请求中的 `refresh_token`。填写刷新令牌，目标目录用 `file_id`，根目录为 `root`。可指定 Drive ID，接口返回新刷新令牌时会更新服务端记录。 |
| PikPak | 在网页版文件请求的 Authorization 中取得自己的访问令牌，去掉 `Bearer ` 前缀。目标目录可填文件夹 ID。仅用于磁力离线任务。 |
| Aria2 | 配置 JSON-RPC 地址如 `http://aria2:6800/jsonrpc` 和 `rpc-secret` 原值。支持跟踪元数据下载产生的后续 GID。 |
| qBittorrent | 填 WebUI 地址如 `http://qbittorrent:8080`、用户名、密码和保存路径。使用 WebUI API v2 会话。 |

夸克和阿里直存会复制分享根目录下的内容。百度、UC、115、PikPak 分享、迅雷、天翼、123 等链接支持识别、搜索和复制提取码，可在相应官方客户端中转存。网盘网页接口受账号授权、风控和版本变化影响。授权失效时使用官方客户端重新登录，更新凭据后再测试。部分账号可能无法调用分享复制接口。

## 搜索来源

新部署默认启用 13 个来源，另有 Nyaa、YTS、Torznab 3 个来源可按需开启。最多可配置 48 个来源，包含已停用的来源。

- 网盘和综合搜索用 PanSou、Yuneu 云盘搜。
- 通用磁力搜索用 Bitsearch、Knaben、APIBay。
- 动漫磁力和网盘分享来自 AnimeGarden、Mikan 蜜柑、ACGNX、ACGNX 全球、ACG.RIP、Kisssub、Comicat 漫猫、MioBT。

已有配置可在 **资源搜索** 的搜索源栏下方点击 **一键添加并保存**，补齐缺少的推荐来源，并将低于 15 秒的单源超时调至 15 秒。已有来源、启用状态和账号凭据保持不变。保存后可立即重新搜索。

也可在 **系统设置 → 搜索源** 点击 **补充推荐搜索源**。若有未保存的编辑，补充内容会合并到草稿，点击 **保存设置** 后生效。应用内 **使用说明** 提供凭据获取、转存下载、搜索源配置和自动入库排障步骤。

编辑来源后先保存再测试连接。测试会向相应来源发送关键词 `test`，成功表示协议交互正常，结果允许为空。来源地址使用最终 HTTP/HTTPS 地址，默认不跟随重定向。每次搜索最多并发查询 5 个来源，每源最多保留 100 条，单次响应限制 4 MiB，默认单源超时 15 秒。合并重复条目的元数据后，超过 500 条时按来源轮流保留结果。

至少有一个启用来源且全部请求成功时，服务端才缓存，默认保留 300 秒，LRU 上限 100 个查询及约 8 MiB 序列化结果。缓存时间设为 0 可关闭。页面会保存当前关键词的整批结果，即使部分来源失败，类别、平台和排序仍可即时切换。去任务中心再返回会保留结果，点击 **强制刷新** 会重新请求。刷新页面或保存设置会清空当前搜索结果。

- **PanSou** 支持公共或自建服务，填写根地址或完整 `/api/search`。使用 `kw`、`res=merge`，解析 `merged_by_type` 或常见 `data.list`、`results` 数组。分组响应按组轮流扫描，每次最多检查 1000 个输入候选（含无效项、重复项和内嵌链接）。合并重复项的元数据后，从磁力开始按各网盘平台轮流取数。可在 API Key 填写 Bearer 令牌。收到 HTTP 400、403 或 5xx 时，在单源超时内等待约 300 毫秒重试一次。
- **Yuneu 云盘搜** 使用 JSON 路径 `data.items`，每次请求最多 50 条网盘分享，读取提取码和发布日期。
- **Bitsearch** 使用 `https://bitsearch.to`，从搜索结果卡片提取磁力、体积、做种数和日期。首页有至少 15 张卡片时继续请求第二页，按 infoHash 去重后最多返回 40 条。两页共用单源超时，第二页失败时保留首页结果。仅允许默认站点跳转至 `https://bitsearch.eu` 的相同搜索路径和参数，跨站时不转发自定义请求头。
- **Knaben** 使用 `https://api.knaben.org/v1` 搜索磁力链接，支持中文关键词，每次请求最多 100 条。镜像地址需包含完整接口路径。
- **AnimeGarden** 通过 `https://api.animes.garden/resources` 聚合动漫花园、蜜柑、Bangumi.moe 和 ANi 等来源，支持 Base32 和十六进制 infoHash。
- **Mikan 蜜柑** 从 RSS 的剧集详情或种子附件地址生成磁力，优先读取精确字节数和发布时间。
- **ACGNX** 和 **ACGNX 全球** 分别使用 `share.acgnx.se` 和 `www.acgnx.se` 的 RSS，从附件和描述中提取磁力。
- **Kisssub、Comicat 漫猫、MioBT** 从 RSS 提取网盘分享，缺少磁力时用种子详情页中的 40 位 infoHash 生成磁力。MioBT 使用 HTTP 明文传输搜索词和结果。
- **ACG.RIP** 使用自定义 RSS 模板 `https://acg.rip/.xml?term={{query}}`，从动漫条目的描述中提取网盘链接和提取码。
- **Prowlarr / Jackett** 在索引器界面复制 Torznab Feed 地址，如 `http://prowlarr:9696/1/api` 或 `http://jackett:9117/api/v2.0/indexers/all/results/torznab/api`，将 API Key 填在独立字段并启用来源。仅有种子下载地址且缺少磁力链接和 infohash 的条目会被跳过。
- **APIBay、Nyaa、YTS** 填站点根地址，可使用自己信任的镜像。APIBay 跳过不含 ASCII 字母或数字的查询，避免返回无关热门榜单。Nyaa 和 YTS 默认停用，可在网络可达或配置代理后开启。搜索代理仅用于搜索，可填写 `http://proxy:7890` 或 HTTPS 代理。连接 NAS 和网盘的客户端不走搜索代理。
- **自定义** 选择 JSON、HTML 或 RSS，URL 支持 `{{query}}`。请求头填写 JSON 对象。JSON 路径支持点分隔和数组下标，如 `data.groups[0].items`。可选 RE2 正则对每个条目或 HTML 取完整匹配，再自动抽取链接和提取码。正则不使用 `/…/g` 外壳。

例如内部搜索服务的 URL 模板为 `http://indexer:9000/search?q={{query}}`，JSON 路径为 `data.items`，以下响应可解析为一条结果。

```json
{"data":{"items":[{"title":"示例 4K HEVC 2.5GB","url":"https://pan.quark.cn/s/example","password":"a1b2"}]}}
```

搜索源 URL 中的普通参数和 `{{query}}` 模板可直接编辑。面板隐藏地址中的 `user:pass@` 凭据和 `apikey`、`api_key`、`key`、`token`、`secret`、`pass`、`password`、`pwd`、`auth` 等敏感参数值。同一来源保留掩码即可沿用原值，更换协议、主机或端口时需重新填写凭据。URL 凭据用于 HTTP Basic 认证，显式设置的 Authorization 请求头优先。自定义请求头的值和代理地址也会脱敏。

## 维护和排障

- **数据与凭据**。`settings.json` 保存配置，`tasks.json` 保留所有活跃任务和按创建时间最近的 300 条已结束任务，`history.json` 保留最近 20 个关键词。面板密码仅保存加盐 scrypt 哈希，登录签名有效期 7 天。第三方凭据需要发送给目标服务，在数据文件中可读。限制数据目录和备份访问权限。页面掩码保持原值，清空字段可移除凭据。只运行一个实例写入同一目录。
- **权限错误**。检查 `./data` 是否可由容器内 UID 1000 写入。使用 rootless Docker 时按宿主机的 UID 映射调整。可用 `docker compose logs --tail=100 panflow` 查看服务启动情况。
- **任务失败**。先查看展开的错误和上游任务。删除仅清除本地记录，不会取消上游作业或删除媒体。重试会重新提交，超时、批量部分成功或服务中断后应先核对目标内容。服务重启会继续跟踪已有远端 ID 的任务。
- **搜不到结果**。查看搜索源状态条，检查代理、授权、镜像、筛选条件与超时。单源故障不会阻止其他来源返回。可以用自有服务替换不可用的公共源。
- **扫描后没有入库**。核对网盘 ID、OpenList 路径、宿主挂载和 Jellyfin 容器内路径是否指向同一位置，并检查挂载缓存、媒体命名与读取权限。
- **升级与备份**。执行 `docker compose stop panflow` 后备份 `data` 和 `.env`，更新源码后执行 `docker compose up -d --build`。面板密码在系统设置中更改，修改已有部署的 `PANEL_PASSWORD` 不会覆盖已保存密码。

## 本地运行与验证

使用 Node.js 22.14+ 和 npm。开发时分别运行 `npm run dev` 和 `npm run dev:web`。Vite 将 `/api` 代理到 3690 端口。生产环境只运行编译后的 Express 服务。

```sh
npm ci
npm run typecheck
npm run build
npm test
npm start
```

Vitest 使用临时数据目录和本地 HTTP 模拟服务，无需实际账号。启动后可用以下命令验证无密码的本地实例。启用密码的实例可使用 `POST /api/login` 返回的签名令牌进行 Bearer 鉴权。

```sh
curl -fsS http://127.0.0.1:3690/api/health
curl -fsS http://127.0.0.1:3690/api/settings
curl -fsS http://127.0.0.1:3690/api/parse \
  -H 'Content-Type: application/json' \
  -d '{"text":"https://pan.quark.cn/s/example 提取码 a1b2"}'
curl -fsS http://127.0.0.1:3690/
```
