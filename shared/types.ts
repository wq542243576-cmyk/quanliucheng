export const platforms = {
  quark: '夸克网盘',
  aliyun: '阿里云盘',
  baidu: '百度网盘',
  uc: 'UC 网盘',
  '115': '115 网盘',
  pikpak: 'PikPak',
  thunder: '迅雷云盘',
  tianyi: '天翼云盘',
  '123': '123 云盘',
  magnet: '磁力链接',
}
export type Platform = keyof typeof platforms
export const channels = {
  openlist: 'OpenList 离线下载',
  quark: '夸克直存',
  aliyun: '阿里直存',
  pikpak: 'PikPak 离线',
  aria2: 'Aria2',
  qbittorrent: 'qBittorrent',
}
export type Channel = keyof typeof channels
export type Integration = Channel | 'jellyfin'
export type SearchKind = 'all' | 'drive' | 'magnet'
export type Sort = 'relevance' | 'size' | 'seeders' | 'time'
export interface SearchResult {
  key: string
  type: 'drive' | 'magnet'
  platform: Platform
  title: string
  url: string
  shareId?: string
  code?: string
  infoHash?: string
  tags: string[]
  size?: number
  seeders?: number
  time?: number
  source: string
}
export interface SourceTelemetry {
  id: string
  name: string
  count: number
  duration: number
  status: 'ok' | 'error' | 'timeout'
  error?: string
}
export interface SearchResponse {
  results: SearchResult[]
  sources: SourceTelemetry[]
  cached: boolean
}
export const providers = ['pansou', 'bitsearch', 'knaben', 'animegarden', 'torznab', 'apibay', 'nyaa', 'yts', 'custom'] as const
export interface SearchSourceConfig {
  id: string
  name: string
  provider: (typeof providers)[number]
  enabled: boolean
  url: string
  apiKey?: string
  headers?: Record<string, string>
  mode?: 'json' | 'html' | 'rss'
  path?: string
  pattern?: string
}
export const defaultSearchTimeoutMs = 15000
export const maxSearchSources = 48
export const bitsearchUrl = 'https://bitsearch.to'
export const knabenUrl = 'https://api.knaben.org/v1'
export const animegardenUrl = 'https://api.animes.garden/resources'
export function recommendedSources(): SearchSourceConfig[] {
  return [
    { id: 'bitsearch', name: 'Bitsearch', provider: 'bitsearch', enabled: true, url: bitsearchUrl },
    { id: 'knaben', name: 'Knaben', provider: 'knaben', enabled: true, url: knabenUrl },
    {
      id: 'acgnx',
      name: 'ACGNX',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://share.acgnx.se/rss.xml?keyword={{query}}',
    },
    {
      id: 'acgrip',
      name: 'ACG.RIP',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://acg.rip/.xml?term={{query}}',
    },
    {
      id: 'kisssub',
      name: 'Kisssub',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://www.kisssub.org/rss-{{query}}.xml',
    },
    {
      id: 'yuneu',
      name: 'Yuneu 云盘搜',
      provider: 'custom',
      mode: 'json',
      path: 'data.items',
      enabled: true,
      url: 'https://so.yuneu.com/api/search?title={{query}}&page_size=50&limit=50',
    },
    { id: 'animegarden', name: 'AnimeGarden', provider: 'animegarden', enabled: true, url: animegardenUrl },
    {
      id: 'mikan',
      name: 'Mikan 蜜柑',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://mikanani.me/RSS/Search?searchstr={{query}}',
    },
    {
      id: 'acgnx-global',
      name: 'ACGNX 全球',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://www.acgnx.se/rss.xml?keyword={{query}}',
    },
    {
      id: 'comicat',
      name: 'Comicat 漫猫',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://www.comicat.org/rss-{{query}}.xml',
    },
    {
      id: 'miobt',
      name: 'MioBT',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'http://www.miobt.com/rss-{{query}}.xml',
    },
  ]
}
export function recommendedSearchUpdate(search: { sources: SearchSourceConfig[]; timeoutMs: number | string }) {
  const missing = recommendedSources().filter(
    (item) => !search.sources.some(
      (s) => s.id === item.id || s.url === item.url || (item.provider !== 'custom' && s.provider === item.provider)
    )
  )
  const sources = [...search.sources, ...missing]
  const timeoutMs = Math.max(Number(search.timeoutMs), defaultSearchTimeoutMs)
  const error = sources.length > maxSearchSources ? `补充后将超过 ${maxSearchSources} 个搜索源上限` : ''
  return { missing, patch: { sources, timeoutMs }, error }
}
interface Account {
  url: string
  username: string
  password: string
}
export interface AppSettings {
  password: string
  openlist: Account & { token: string; path: string; tool: string; favorites: string[]; refresh: boolean }
  jellyfin: { url: string; apiKey: string; scan: boolean }
  quark: { cookie: string; folderId: string }
  aliyun: { refreshToken: string; folderId: string; driveId: string }
  pikpak: { token: string; folderId: string }
  aria2: { url: string; secret: string; path: string }
  qbittorrent: Account & { path: string }
  search: { proxy: string; cacheSeconds: number; timeoutMs: number; sources: SearchSourceConfig[] }
}
export interface TransferRequest {
  url: string
  title: string
  code?: string
  channel: Channel
  openlistTool?: string
  target: string
  refreshPath: string
  refresh: boolean
  scan: boolean
}
export interface TaskRecord extends TransferRequest {
  id: string
  createdAt: number
  status: 'queued' | 'running' | 'completed' | 'failed'
  progress: number
  remoteId?: string
  error?: string
  effects: Partial<Record<'openlist' | 'jellyfin', string>>
}
export interface OpenListEntry {
  name: string
  is_dir: boolean
  size: number
}
export interface OpenListDirectory {
  entries: OpenListEntry[]
  provider: string | null
  write: boolean | null
}
export function isOpenListToolName(name: unknown): name is string {
  return typeof name === 'string' && name === name.trim() && /^[\p{L}\p{N}][\p{L}\p{N} ._+-]{0,79}$/u.test(name)
}
export function isOpenListMagnetTool(name: unknown): name is string {
  return isOpenListToolName(name) && name.toLowerCase() !== 'simplehttp'
}
export interface Health {
  status: string
  uptime: number
  rssMB: number
  version: string
}
export function configured(s: AppSettings, name: Integration) {
  switch (name) {
    case 'openlist':
      return !!(s.openlist.url && (s.openlist.token || s.openlist.username))
    case 'jellyfin':
      return !!(s.jellyfin.url && s.jellyfin.apiKey)
    case 'quark':
      return !!s.quark.cookie
    case 'aliyun':
      return !!s.aliyun.refreshToken
    case 'pikpak':
      return !!s.pikpak.token
    default:
      return !!s[name].url
  }
}
