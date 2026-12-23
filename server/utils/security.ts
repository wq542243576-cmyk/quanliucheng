import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import * as v from 'valibot'
import { maxSearchSources, providers, type AppSettings } from '../../shared/types.js'
import { httpUrl, Problem } from './http.js'

export const MASK = '••••••••'
const random = () => randomBytes(24).toString('hex')
const equal = (a: string, b: string) =>
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export function hash(password: string, salt = random()) {
  return salt + '.' + scryptSync(password, salt, 32).toString('hex')
}
export function verify(password: string, stored: string) {
  return !!stored && equal(hash(password, stored.split('.')[0]), stored)
}
const sign = (payload: string, key: string) => createHmac('sha256', key).update(payload).digest('base64url')
export function issue(key: string) {
  const payload = Date.now() + 7 * 86400000 + '.' + random()
  return payload + '.' + sign(payload, key)
}
export function valid(token: string, key: string) {
  const [end, salt, sig, ...rest] = token.split('.')
  return (
    !!key && !!sig && !rest.length && Number(end) > Date.now() && equal(sign(end + '.' + salt, key), sig)
  )
}

const str = v.pipe(v.string(), v.maxLength(16384))
const bool = v.boolean()
const path = v.pipe(str, v.startsWith('/'))
const account = { url: str, username: str, password: str }
const folderId = str
const source = v.object({
  id: v.pipe(str, v.nonEmpty()),
  name: v.pipe(str, v.nonEmpty()),
  provider: v.picklist(providers),
  enabled: bool,
  url: str,
  apiKey: v.optional(str),
  headers: v.optional(v.record(str, str)),
  mode: v.optional(v.picklist(['json', 'html', 'rss'])),
  path: v.optional(str),
  pattern: v.optional(v.pipe(str, v.maxLength(512))),
})
const range = (min: number, max: number) =>
  v.pipe(v.number(), v.integer(), v.minValue(min), v.maxValue(max))
const schema = v.object({
  password: str,
  openlist: v.object({ ...account, token: str, path, tool: str, favorites: v.array(path), refresh: bool }),
  jellyfin: v.object({ url: str, apiKey: str, scan: bool }),
  quark: v.object({ cookie: str, folderId }),
  aliyun: v.object({ refreshToken: str, folderId, driveId: str }),
  pikpak: v.object({ token: str, folderId }),
  aria2: v.object({ url: str, secret: str, path: str }),
  qbittorrent: v.object({ ...account, path: str }),
  search: v.object({
    proxy: str,
    cacheSeconds: range(0, 86400),
    timeoutMs: range(500, 60000),
    sources: v.pipe(v.array(source), v.maxLength(maxSearchSources)),
  }),
})

const userInfo = /^(\s*https?:\/\/)([^/?#\\]+)@/i
const sensitive = new Set([
  'apikey', 'key', 'token', 'accesstoken', 'refreshtoken', 'authtoken', 'secret', 'clientsecret',
  'pass', 'password', 'pwd', 'auth', 'authorization',
])

// Change only credential values. Re-serializing the URL would encode {{query}} and change escapes.
function mapSourceSecrets(url: string, replace: (key: string, value: string) => string) {
  const value = url.replace(userInfo, (_, scheme, info) => scheme + replace('@', info) + '@')
  const start = value.indexOf('?')
  const end = value.indexOf('#')
  if (start < 0 || (end >= 0 && end < start)) return value
  const query = value.slice(start + 1, end < 0 ? undefined : end)
    .replace(/(^|&)([^&=]+)=([^&]*)/g, (part, sep, name, raw) => {
      const key = new URLSearchParams(name).keys().next().value?.toLowerCase()
      if (!key || !sensitive.has(key.replace(/[_-]/g, ''))) return part
      return sep + name + '=' + replace(key, raw)
    })
  return value.slice(0, start + 1) + query + (end < 0 ? '' : value.slice(end))
}

function sourceUrl(url: string, previous?: string) {
  if (previous === undefined) return mapSourceSecrets(url, (_, value) => value && MASK)
  if (url === MASK) return previous
  if (!url.includes(MASK)) return url
  const sameOrigin = previous && httpUrl(url, true).origin === httpUrl(previous, true).origin
  const saved = new Map<string, string[]>()
  mapSourceSecrets(previous, (key, value) => {
    if (!saved.has(key)) saved.set(key, [])
    saved.get(key)!.push(value)
    return value
  })
  return mapSourceSecrets(url, (key, value) => {
    const old = saved.get(key)?.shift()
    if (value !== MASK) return value
    if (old === undefined || !sameOrigin)
      throw new Problem('搜索源地址或凭据已变更，请重新填写凭据')
    return old
  })
}

export function validate(raw: unknown): AppSettings {
  const data = v.safeParse(schema, raw)
  if (!data.success) throw new Problem('设置格式错误，请检查目录、来源或数值范围')
  const s = data.output
  if (s.search.proxy) httpUrl(s.search.proxy, true)
  const ids = new Set<string>()
  for (const item of s.search.sources) {
    if (ids.has(item.id)) throw new Problem('搜索源 ID 重复')
    ids.add(item.id)
    if (item.enabled || item.url) httpUrl(item.url.replaceAll('{{query}}', 'test'), userInfo.test(item.url))
    try {
      new Headers(item.headers)
    } catch {
      throw new Problem('请求头格式错误')
    }
  }
  for (const item of [s.openlist, s.jellyfin, s.aria2, s.qbittorrent]) {
    if (item.url && /[?#]/.test(httpUrl(item.url).href)) throw new Problem('集成地址不能包含查询参数或锚点')
  }
  return s
}

// Use one traversal in both directions so every masked field also supports round trips.
function credentials(s: AppSettings, previous?: AppSettings) {
  const secret = (value: string, old = '') =>
    previous ? (value === MASK ? old : value) : value ? MASK : ''
  s.password =
    previous && s.password && s.password !== MASK
      ? hash(s.password)
      : secret(s.password, previous?.password)
  for (const key of ['openlist', 'qbittorrent'] as const) {
    s[key].password = secret(s[key].password, previous?.[key].password)
  }
  s.openlist.token = secret(s.openlist.token, previous?.openlist.token)
  s.jellyfin.apiKey = secret(s.jellyfin.apiKey, previous?.jellyfin.apiKey)
  s.quark.cookie = secret(s.quark.cookie, previous?.quark.cookie)
  s.aliyun.refreshToken = secret(s.aliyun.refreshToken, previous?.aliyun.refreshToken)
  s.pikpak.token = secret(s.pikpak.token, previous?.pikpak.token)
  s.aria2.secret = secret(s.aria2.secret, previous?.aria2.secret)
  s.search.proxy = secret(s.search.proxy, previous?.search.proxy)
  for (const item of s.search.sources) {
    const old = previous?.search.sources.find((p) => p.id === item.id)
    if (item.apiKey) item.apiKey = secret(item.apiKey, old?.apiKey)
    item.url = sourceUrl(item.url, previous ? old?.url || '' : undefined)
    if (item.headers)
      for (const name of Object.keys(item.headers)) {
        item.headers[name] = secret(item.headers[name], old?.headers?.[name])
      }
  }
  return s
}
export function mask(settings: AppSettings) {
  return credentials(structuredClone(settings))
}
function plainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}
export function merge(settings: AppSettings, input: unknown) {
  if (!plainObject(input)) throw new Problem('无效设置')
  if (Object.hasOwn(input, 'password') && typeof input.password !== 'string')
    throw new Problem('无效的面板密码')
  const merged = Object.fromEntries(
    Object.entries(settings).map(([name, old]) => {
      if (!Object.hasOwn(input, name)) return [name, old]
      const next = input[name]
      if (typeof old !== 'object') return [name, next]
      if (!plainObject(next)) throw new Problem('无效的配置项')
      return [name, { ...old, ...next }]
    })
  )
  const result = v.safeParse(schema, merged)
  if (!result.success) throw new Problem('设置格式错误，请检查来源、绝对路径及数值范围')
  // A partial update must not hash an existing hash a second time.
  if (!Object.hasOwn(input, 'password')) result.output.password = MASK
  return validate(credentials(result.output, settings))
}
