import { useEffect, useState } from 'react'
import {
  Save,
  Plus,
  PlugZap,
  X,
  Trash2,
  Cloud,
  Network,
  Download,
  Radio,
  ShieldCheck,
  Star,
} from 'lucide-react'
import {
  defaultSearchTimeoutMs,
  knabenUrl,
  providers,
  recommendedSources,
  type Integration,
  type AppSettings,
  type Health,
  type SearchSourceConfig,
} from '../shared/types.js'
import { api, type Notify } from './api.js'

const sections = [
  { name: '媒体联动', icon: Network },
  { name: '网盘账号', icon: Cloud },
  { name: '下载器', icon: Download },
  { name: '搜索源', icon: Radio },
  { name: '安全与状态', icon: ShieldCheck },
]
const inputs: Record<Integration, [string, string, string?, boolean?][]> = {
  openlist: [
    ['url', '服务地址', 'http://openlist:5244'],
    ['token', 'Token（优先）', '管理令牌或登录 Token', true],
    ['username', '用户名', '使用 Token 时可留空'],
    ['password', '密码', '', true],
    ['path', '默认目录', '/电影'],
    ['tool', '离线下载工具', 'aria2'],
  ],
  jellyfin: [
    ['url', '服务地址', 'http://jellyfin:8096'],
    ['apiKey', 'API Key', '', true],
  ],
  quark: [
    ['cookie', 'Cookie', '完整 Cookie', true],
    ['folderId', '目标文件夹 ID', '0'],
  ],
  aliyun: [
    ['refreshToken', 'Refresh Token', '', true],
    ['driveId', 'Drive ID', '默认使用账号返回值'],
    ['folderId', '目标文件夹 ID', 'root'],
  ],
  pikpak: [
    ['token', 'Access Token', '不含 Bearer 前缀', true],
    ['folderId', '目标文件夹 ID', '可留空'],
  ],
  aria2: [
    ['url', 'JSON-RPC 地址', 'http://aria2:6800/jsonrpc'],
    ['secret', 'RPC 密钥', '', true],
    ['path', '默认保存路径', '/downloads'],
  ],
  qbittorrent: [
    ['url', 'WebUI 地址', 'http://qbittorrent:8080'],
    ['username', '用户名'],
    ['password', '密码', '', true],
    ['path', '默认保存路径', '/downloads'],
  ],
}
const groups: [Integration, string][][] = [
  [
    ['openlist', 'OpenList / AList v3'],
    ['jellyfin', 'Jellyfin'],
  ],
  [
    ['quark', '夸克网盘'],
    ['aliyun', '阿里云盘'],
    ['pikpak', 'PikPak'],
  ],
  [
    ['aria2', 'Aria2'],
    ['qbittorrent', 'qBittorrent'],
  ],
]
const hints = {
  pansou: 'https://example.com/api/search',
  knaben: knabenUrl,
  torznab: 'http://prowlarr:9696/1/api',
  apibay: 'https://apibay.org',
  nyaa: 'https://nyaa.si',
  yts: 'https://yts.mx',
  custom: 'https://example.com/search?q={{query}}',
}
const mask = '••••••••'
const limits = {
  cacheSeconds: { label: '缓存时间（秒，0 关闭）', min: 0, max: 86400 },
  timeoutMs: { label: '单源超时（毫秒）', min: 500, max: 60000 },
}
type Timing = keyof typeof limits
type Draft = Omit<AppSettings, 'search'> & {
  search: Omit<AppSettings['search'], Timing> & Record<Timing, number | string>
}
function Field({
  label,
  value,
  hint = '',
  secret,
  onChange,
}: {
  label: string
  value: string
  hint?: string
  secret?: boolean
  onChange: (v: string) => void
}) {
  return (
    <label>
      {label}
      <input
        autoComplete={secret ? 'new-password' : 'off'}
        type={secret ? 'password' : 'text'}
        placeholder={hint}
        value={value}
        onFocus={(e) => {
          if (value === mask) e.currentTarget.select()
        }}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}
function Source({
  s,
  change,
  remove,
  test,
}: {
  s: SearchSourceConfig
  change: (v: Partial<SearchSourceConfig>) => void
  remove: () => void
  test: () => void
}) {
  const [expanded, setExpanded] = useState(!s.url && s.enabled)
  const [headers, setHeaders] = useState(JSON.stringify(s.headers || {}, null, 2))
  const [error, setError] = useState(false)
  useEffect(() => {
    if (
      s.headers &&
      Object.values(s.headers).some((value) => value === mask) &&
      Object.values(s.headers).every((value) => value === mask)
    )
      setHeaders(JSON.stringify(s.headers, null, 2))
  }, [s.headers])
  return (
    <details className="card" open={expanded} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary>
        <span className="between">
          <strong>
            {s.name || '新搜索源'} <small> / {s.provider}</small>
          </strong>
          <span className={s.enabled ? 'completed' : 'muted'}>{s.enabled ? '启用中' : '已停用'}</span>
        </span>
      </summary>
      <div className="stack sourceForm">
        <div className="grid">
          <Field label="名称" value={s.name} onChange={(name) => change({ name })} />
          <label>
            适配器
            <select
              value={s.provider}
              onChange={(e) => change({ provider: e.target.value as SearchSourceConfig['provider'] })}
            >
              {providers.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <Field
            label={s.provider === 'custom' ? 'URL 模板 · {{query}}' : '接口或镜像地址'}
            value={s.url}
            hint={hints[s.provider]}
            onChange={(url) => change({ url })}
          />
          {['pansou', 'torznab', 'custom'].includes(s.provider) && (
            <Field
              label="API Key"
              value={s.apiKey || ''}
              secret
              onChange={(apiKey) => change({ apiKey })}
            />
          )}
          {s.provider === 'custom' && (
            <>
              <label>
                内容格式
                <select
                  value={s.mode || 'json'}
                  onChange={(e) => change({ mode: e.target.value as SearchSourceConfig['mode'] })}
                >
                  <option value="json">JSON</option>
                  <option value="html">HTML</option>
                  <option value="rss">RSS</option>
                </select>
              </label>
              {(!s.mode || s.mode === 'json') && (
                <Field
                  label="JSON 路径"
                  value={s.path || ''}
                  hint="data.items"
                  onChange={(path) => change({ path })}
                />
              )}
              <Field
                label="匹配完整链接及提取码的正则（RE2）"
                value={s.pattern || ''}
                onChange={(pattern) => change({ pattern })}
              />
            </>
          )}
        </div>
        <label>
          自定义请求头（JSON 对象）
          <textarea
            aria-invalid={error}
            value={headers}
            onChange={(e) => {
              setHeaders(e.target.value)
              try {
                const value = JSON.parse(e.target.value || '{}')
                if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
                change({ headers: value })
                setError(false)
              } catch {
                setError(true)
              }
            }}
          />
          {error && <small className="bad">请求头格式错误，请修正后保存</small>}
        </label>
        <div className="between wrap">
          <label className="row">
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            启用
          </label>
          <div className="row">
            <button onClick={test}>
              <PlugZap />
              测试连接
            </button>
            <button onClick={remove}>
              <Trash2 />
              删除
            </button>
          </div>
        </div>
      </div>
    </details>
  )
}
export function Settings({
  data,
  setData,
  notify,
  health,
}: {
  data: AppSettings
  setData: (d: AppSettings) => void
  notify: Notify
  health?: Health
}) {
  const [draft, setDraft] = useState<Draft>(data)
  const [group, setGroup] = useState(0)
  const [favorite, setFavorite] = useState('')
  const [busy, setBusy] = useState(false)
  const [tools, setTools] = useState<string[]>([])
  const { openlist, search } = draft
  const update = (name: Integration | 'search', patch: object) =>
    setDraft({ ...draft, [name]: { ...draft[name], ...patch } })
  const favorites = (items: string[]) => update('openlist', { favorites: items })
  const sources = (items: SearchSourceConfig[]) => update('search', { sources: items })
  async function supplementSources() {
    const missing = recommendedSources().filter(
      (item) =>
        !search.sources.some(
          (s) => s.id === item.id || s.url === item.url || (item.provider === 'knaben' && s.provider === 'knaben')
        )
    )
    const timeoutMs = Math.max(Number(search.timeoutMs), defaultSearchTimeoutMs)
    if (!missing.length && timeoutMs === Number(search.timeoutMs)) return notify('推荐搜索源已齐全')
    if (search.sources.length + missing.length > 24) return notify('补充后将超过 24 个搜索源上限', true)
    const patch = { sources: [...search.sources, ...missing], timeoutMs }
    if (draft !== data) {
      update('search', patch)
      return notify('已补充到当前草稿，请保存设置后生效')
    }
    setBusy(true)
    try {
      const saved = await api<AppSettings>('settings', 'PUT', { search: patch })
      setData(saved)
      setDraft(saved)
      notify('推荐搜索源和超时设置已更新')
    } catch (e) {
      notify((e as Error).message, true)
    } finally {
      setBusy(false)
    }
  }
  function timing(key: Timing) {
    const { label, min, max } = limits[key]
    const value = Number(search[key])
    if (search[key] === '' || !Number.isInteger(value) || value < min || value > max) {
      notify(label + '需填写 ' + min + ' 至 ' + max + ' 的整数', true)
      return
    }
    return value
  }
  async function run(name?: string) {
    if (document.querySelector('[aria-invalid=true]')) return notify('请先修正请求头格式', true)
    const cacheSeconds = timing('cacheSeconds')
    if (cacheSeconds === undefined) return
    const timeoutMs = timing('timeoutMs')
    if (timeoutMs === undefined) return
    if (name && draft !== data) return notify('请先保存设置再测试', true)
    setBusy(true)
    try {
      if (name) {
        await api('test/' + name, 'POST')
        notify('连接成功')
        if (name === 'openlist') setTools(await api<string[]>('openlist/tools'))
      } else {
        const saved = await api<AppSettings>('settings', 'PUT', {
          ...draft,
          search: { ...search, cacheSeconds, timeoutMs },
        })
        setData(saved)
        setDraft(saved)
        notify('设置已保存')
      }
    } catch (e) {
      notify((e as Error).message, true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack">
      <div className="between wrap">
        <div className="tabs wrap settingsTabs">
          {sections.map(({ name, icon: Icon }, i) => (
            <button className={group === i ? 'active' : ''} key={name} onClick={() => setGroup(i)}>
              <Icon />
              {name}
            </button>
          ))}
        </div>
        <button className="primary" disabled={busy} onClick={() => run()}>
          <Save />
          保存设置
        </button>
      </div>
      <small>密钥已脱敏，留原值可保留，清空即移除。修改后请先保存，再测试连接。</small>
      {groups[group]?.map(([name, title]) => (
        <section className="card stack" key={name}>
          <div className="between">
            <h2>{title}</h2>
            <button disabled={busy} onClick={() => run(name)}>
              <PlugZap />
              测试连接
            </button>
          </div>
          <div className="grid">
            {inputs[name].map(([key, label, hint, secret]) => (
              <Field
                key={key}
                label={label}
                value={(draft[name] as Record<string, unknown>)[key] as string}
                hint={hint}
                secret={secret}
                onChange={(v) => update(name, { [key]: v })}
              />
            ))}
          </div>
          {name === 'openlist' && (
            <>
              {tools.length > 0 && (
                <div className="badges">
                  可用工具{' '}
                  {tools.map((tool) => (
                    <button key={tool} onClick={() => update(name, { tool })}>
                      {tool}
                    </button>
                  ))}
                </div>
              )}
              <label className="row">
                <input
                  type="checkbox"
                  checked={openlist.refresh}
                  onChange={(e) => update(name, { refresh: e.target.checked })}
                />
                默认在完成后刷新目录缓存
              </label>
              <h3>收藏目录</h3>
              <div className="row">
                <input
                  placeholder="/电影/纪录片"
                  value={favorite}
                  onChange={(e) => setFavorite(e.target.value)}
                />
                <button
                  disabled={!favorite.startsWith('/')}
                  onClick={() => {
                    favorites([...new Set([...openlist.favorites, favorite.trim()])])
                    setFavorite('')
                  }}
                >
                  <Star />
                  收藏
                </button>
              </div>
              <div className="badges">
                {openlist.favorites.map((p) => (
                  <button key={p} onClick={() => favorites(openlist.favorites.filter((f) => f !== p))}>
                    {p}
                    <X />
                  </button>
                ))}
              </div>
            </>
          )}
          {name === 'jellyfin' && (
            <label className="row">
              <input
                type="checkbox"
                checked={draft.jellyfin.scan}
                onChange={(e) => update(name, { scan: e.target.checked })}
              />
              默认在完成后扫描媒体库
            </label>
          )}
        </section>
      ))}
      {group === 3 && (
        <>
          <section className="card stack">
            <h2>搜索策略</h2>
            <div className="grid">
              <Field
                secret
                label="搜索代理"
                value={search.proxy}
                hint="http://proxy:7890"
                onChange={(proxy) => update('search', { proxy })}
              />
              {(Object.keys(limits) as Timing[]).map((key) => (
                <label key={key}>
                  {limits[key].label}
                  <input
                    type="number"
                    min={limits[key].min}
                    max={limits[key].max}
                    value={search[key]}
                    onChange={(e) => update('search', { [key]: e.target.value })}
                    onBlur={() => {
                      const value = timing(key)
                      if (value !== undefined && value !== search[key]) update('search', { [key]: value })
                    }}
                  />
                </label>
              ))}
            </div>
          </section>
          <div className="between wrap">
            <h2>搜索源管理</h2>
            <button
              disabled={busy}
              title="补充 Knaben 和 ACG.RIP，单源超时不足 15 秒时调至 15 秒"
              onClick={supplementSources}
            >
              <Plus />
              补充推荐搜索源
            </button>
            <button
              onClick={() =>
                sources([
                  {
                    id: Date.now().toString(),
                    name: '新搜索源',
                    provider: 'custom',
                    enabled: true,
                    url: '',
                    mode: 'json',
                  },
                  ...search.sources,
                ])
              }
            >
              <Plus />
              添加来源
            </button>
          </div>
          {search.sources.map((s) => (
            <Source
              key={s.id}
              s={s}
              change={(patch) =>
                sources(search.sources.map((row) => (row.id === s.id ? { ...s, ...patch } : row)))
              }
              remove={() => sources(search.sources.filter((row) => row.id !== s.id))}
              test={() => run('source/' + encodeURIComponent(s.id))}
            />
          ))}
        </>
      )}
      {group === 4 && (
        <>
          <section className="card stack">
            <h2>面板安全</h2>
            <Field
              label="面板密码"
              value={draft.password}
              secret
              hint="留空关闭密码保护"
              onChange={(password) => setDraft({ ...draft, password })}
            />
            <small>面板有权操作下载器和网盘，建议设置强密码并仅在可信网络中使用。</small>
          </section>
          <section className="card stack">
            <h2>系统状态</h2>
            {health && (
              <div className="badges">
                <b>服务正常</b>
                <span>v{health.version}</span>
                <span>内存 {health.rssMB} MB</span>
                <span>已运行 {Math.floor(health.uptime / 60)} 分钟</span>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
