import type { SearchResult, SearchSourceConfig } from '../../../../shared/types.js'
import { parseLinks, sizeBytes, type LinkFilter } from '../../../utils/parser.js'
import { Problem } from '../../../utils/http.js'

export interface Context {
  source: SearchSourceConfig
  query: string
  options: {
    headers?: Record<string, string>
    proxy: string
    signal: AbortSignal
    timeout: number
    allowCredentials?: boolean
  }
}
export type Provider = (ctx: Context) => Promise<SearchResult[]>
export function browserHeaders(custom?: Record<string, string>) {
  const headers = new Headers(custom)
  if (!headers.has('user-agent'))
    headers.set(
      'user-agent',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    )
  if (!headers.has('accept')) headers.set('accept', 'application/json')
  return headers
}
export const rows = (value: any) => (Array.isArray(value) ? value : value ? [value] : [])
const entities: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', equals: '=',
}
export function decodeHtml(text: string) {
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|equals|#x[\da-f]+|#\d+);/gi, (entity, name: string) => {
    if (name[0] !== '#') return entities[name.toLowerCase()]
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
}
export function date(value: unknown) {
  const n = Number(value)
  return (n > 0 ? (n < 1e12 ? n * 1000 : n) : Date.parse(String(value))) || undefined
}
export function extract(row: any, source: string, title?: string, include?: LinkFilter): SearchResult[] {
  if (typeof row === 'string') return parseLinks(row, { source, title }, include)
  if (!row || typeof row !== 'object') return []
  const label = row.title || row.note || row.name || title
  if (Array.isArray(row.links)) {
    const results = []
    for (const item of row.links.slice(0, 100)) {
      if (!Array.isArray(item?.links)) results.push(...extract(item, source, label, include))
      if (results.length >= 100) break
    }
    return results
  }
  const link = row.url || row.link || row.magnet || row.content || row.text
  const raw = typeof link === 'string' ? link : JSON.stringify(row).replace(/["{},]/g, ' ')
  return parseLinks(raw, {
    source,
    title: label ? String(label) : undefined,
    code: String(row.password || row.pwd || row.code || row.extract_code || ''),
    time: date(row.datetime || row.time || row.pubDate || row.times || row.createdAt || row.publishDate),
    size: sizeBytes(String(row.size)),
    seeders: Number(row.seeders) || undefined,
  }, include)
}
function xmlText(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const node = value as Record<string, unknown>
  for (const key of ['#text', '@_href']) {
    const part = node[key]
    if (typeof part === 'string' && part.trim()) return part.trim()
  }
  return ''
}
export async function feed(xml: string) {
  if (/<!DOCTYPE/i.test(xml) || !/<(?:rss|feed)(?:\s|>)/i.test(xml)) throw new Problem('RSS 格式错误')
  const { XMLParser } = await import('fast-xml-parser')
  const parsed = new XMLParser({ ignoreAttributes: false, parseTagValue: false, maxNestedTags: 60 }).parse(
    xml
  )
  return rows(parsed.rss?.channel?.item ?? parsed.feed?.entry).slice(0, 100).map((item) => ({
    ...item,
    title: xmlText(item.title),
    link: rows(item.link).map(xmlText).filter(Boolean).join(' '),
    guid: xmlText(item.guid),
    description: xmlText(item.description),
    'content:encoded': xmlText(item['content:encoded']),
    content: xmlText(item.content),
    pubDate: xmlText(item.pubDate) || xmlText(item.torrent?.pubDate),
  }))
}
