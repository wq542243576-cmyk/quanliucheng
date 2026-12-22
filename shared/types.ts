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
export const providers = ['pansou', 'knaben', 'torznab', 'apibay', 'nyaa', 'yts', 'custom'] as const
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
export const knabenUrl = 'https://api.knaben.org/v1'
export function recommendedSources(): SearchSourceConfig[] {
  return [
    { id: 'knaben', name: 'Knaben', provider: 'knaben', enabled: true, url: knabenUrl },
    {
      id: 'acgrip',
      name: 'ACG.RIP',
      provider: 'custom',
      mode: 'rss',
      enabled: true,
      url: 'https://acg.rip/.xml?term={{query}}',
    },
  ]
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
