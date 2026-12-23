import type { Platform, SearchResult } from '../../shared/types.js'

const sites: [Platform, RegExp, RegExp][] = [
  ['quark', /^(?:pan|drive)\.quark\.cn$/, /^\/s\/([\w-]+)/],
  ['aliyun', /^(?:www\.)?(?:aliyundrive|alipan)\.com$/, /^\/s\/([\w-]+)/],
  ['baidu', /^(?:pan|yun)\.baidu\.com$/, /^\/s\/([\w-]+)/],
  ['uc', /^(?:drive|fast|pan)\.uc\.cn$/, /^\/s\/([\w-]+)/],
  ['115', /^(?:www\.)?(?:115|115cdn|anxia)\.com$/, /^\/s\/([\w-]+)/],
  ['pikpak', /^(?:www\.)?(?:mypikpak|pikpak)\.com$/, /^\/s\/([\w-]+)/],
  ['thunder', /^pan\.xunlei\.com$/, /^\/s\/([\w-]+)/],
  ['tianyi', /^cloud\.189\.cn$/, /^\/(?:t|web\/share)\/([\w-]+)/],
  ['123', /^(?:www\.)?123(?:pan|684|865|912|952|592|panlink)\.(?:com|cn|cc)$/, /^\/s\/([\w-]+)/],
]
const qualities: [RegExp, string][] = [
  [/8k|4320p/i, '8K'],
  [/4k|2160p|uhd/i, '4K'],
  [/1080[pi]?/i, '1080P'],
  [/720p/i, '720P'],
  [/hdr10\+?/i, 'HDR10'],
  [/hdr(?!10)/i, 'HDR'],
  [/杜比|dolby|\bdv\b/i, '杜比'],
  [/hevc|[hx][. ]?265/i, 'HEVC'],
  [/avc|[hx][. ]?264/i, 'H.264'],
  [/av1/i, 'AV1'],
  [/中字|中文字幕|简[繁中]|繁中|双语|chs|cht/i, '中字'],
  [/国语|国配/, '国语'],
  [/remux/i, 'REMUX'],
]
export function sizeBytes(text: string) {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:([KMGT])i?)?B\b/i)
  if (m) return Math.round(Number(m[1]) * 1024 ** (m[2] ? 'KMGT'.indexOf(m[2].toUpperCase()) + 1 : 0))
  if (/^\d+$/.test(text)) return Number(text)
}
export function normalizeHash(hash: string) {
  if (/^[0-9a-f]{40}$/i.test(hash)) return hash.toLowerCase()
  if (!/^[a-z2-7]{32}$/i.test(hash)) return
  const bits = Array.from(hash.toUpperCase(), (c) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')
  ).join('')
  return bits
    .match(/.{4}/g)!
    .map((x) => parseInt(x, 2).toString(16))
    .join('')
}
export function magnet(hash: string, title: string) {
  if (!normalizeHash(hash)) return ''
  const params = new URLSearchParams({ dn: title })
  for (const tr of ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce'])
    params.append('tr', tr)
  return 'magnet:?xt=urn:btih:' + hash + '&' + params
}
type Meta = Partial<Pick<SearchResult, 'title' | 'time' | 'size' | 'code' | 'seeders' | 'source'>>
export type LinkFilter = (platform: Platform, key: string) => boolean
const codePattern = /(?:提取码|访问码|密码|口令|提取密码|pwd|passcode)[\s:=：]*([a-z0-9]{3,12})/i
const linkPattern = /(?:https?:\/\/|magnet:\?)[^\s<>"'，。；、【】（）：\u4e00-\u9fff]+/gi
export function parseLinks(input: string, meta: Meta = {}, include?: LinkFilter): SearchResult[] {
  const text = input.replaceAll('&amp;', '&').replaceAll('\\/', '/')
  const links: RegExpMatchArray[] = []
  for (const m of text.matchAll(linkPattern)) {
    links.push(m)
    if (links.length >= 101) break
  }
  const out: SearchResult[] = []
  let valid = 0
  for (const [index, match] of links.slice(0, 100).entries()) {
    const raw = match[0].replace(/[.,;)\]}]+$/, '')
    if (raw.length > 8192) continue
    let link: URL
    try {
      link = new URL(raw)
    } catch {
      continue
    }
    const query = link.searchParams
    let resource: Pick<SearchResult, 'type' | 'platform' | 'key' | 'infoHash' | 'shareId'>
    if (link.protocol === 'magnet:') {
      const xt = query.getAll('xt').find((v) => /^urn:btih:/i.test(v))
      const infoHash = normalizeHash(xt?.slice(9) || '')
      if (!infoHash) continue
      resource = { type: 'magnet', platform: 'magnet', infoHash, key: 'magnet:' + infoHash }
    } else {
      if (link.username || link.password || link.port) continue
      const site = sites.find(([, host]) => host.test(link.hostname))
      if (!site) continue
      const [platform, , path] = site
      let shareId = link.pathname.match(path)?.[1]
      if (platform === 'tianyi' && !shareId) shareId = query.get('code') || ''
      if (platform === 'baidu' && !shareId) {
        const surl = query.get('surl')
        if (surl) shareId = surl.startsWith('1') ? surl : '1' + surl
      }
      if (!shareId || !/^[\w-]+$/.test(shareId)) continue
      resource = { type: 'drive', platform, shareId, key: platform + ':' + shareId }
    }
    valid++
    if (include && !include(resource.platform, resource.key)) continue

    const end = match.index! + match[0].length
    const next = links[index + 1]?.index
    const snippet = text.slice(end, Math.min(next ?? Infinity, end + 100))
    const previous = links[index - 1]
    const start = previous ? previous.index! + previous[0].length : 0
    const before = text.slice(Math.max(start, match.index! - 180), match.index)
    const prefix = before.slice(before.lastIndexOf('\n') + 1).trim()
    const label = String(meta.title || '').trim() || query.get('dn')?.trim()
    const title = (label || prefix || link.hostname || '磁力资源').slice(0, 260)
    const details = title + ' ' + snippet.split('\n')[0]
    const base = {
      title,
      url: raw,
      source: meta.source || '手动添加',
      size: meta.size || (/^\d+$/.test(title) ? undefined : sizeBytes(title) || sizeBytes(details)),
      seeders: meta.seeders,
      time: meta.time,
      tags: qualities.filter(([re]) => re.test(details)).map(([, label]) => label),
    }
    if (resource.type === 'magnet') {
      out.push({ ...base, ...resource })
      continue
    }
    // A code on the next link's line belongs to that link. Don't reuse an inline suffix twice.
    const newline = snippet.lastIndexOf('\n')
    const suffix = next === end + snippet.length && newline >= 0 ? snippet.slice(0, newline) : snippet
    const code =
      query.get('pwd') ||
      query.get('password') ||
      query.get('passcode') ||
      new URLSearchParams(link.hash.slice(1)).get('password') ||
      meta.code ||
      suffix.match(codePattern)?.[1] ||
      ((!previous || before.includes('\n')) && prefix.match(codePattern)?.[1]) ||
      label?.match(codePattern)?.[1]
    out.push({
      ...base,
      ...resource,
      code: code?.slice(0, 32),
    })
  }
  if (valid === 1 && out[0]?.type === 'drive' && !out[0].code) {
    // Ignore unrelated URLs (including their query parameters) when looking for a standalone code.
    const plain = text.replace(linkPattern, ' ')
    out[0].code = plain.match(codePattern)?.[1]
  }
  return out
}
