import { request, Problem } from '../../../utils/http.js'
import { magnet, sizeBytes } from '../../../utils/parser.js'
import { decodeHtml, extract, feed, rows, type Provider } from './common.js'

function rssText(html: string) {
  return decodeHtml(html)
    // ACG.RIP may truncate the anchor text and closing tag after a complete href.
    .replace(/<a\b([^<>]*)>([^<]*)/gi, (_, attrs, label) => {
      const href = attrs.match(/\shref\s*=\s*["']?([^\s"'<>]+)/i)?.[1]
      if (!href) return ' ' + label
      const text = label.replace(/^\s*(?:https?:\/\/|magnet:\?)[^\s，。；、\u4e00-\u9fff]*/i, '')
      return ' ' + href + ' ' + text
    })
    .replace(/<[^<>]*>/g, ' ')
}

export const custom: Provider = async ({ source, query, options }) => {
  const url = source.url.replaceAll('{{query}}', encodeURIComponent(query))
  if (source.apiKey) options.headers = { ...options.headers, Authorization: 'Bearer ' + source.apiKey }
  const response = await request(url, options)
  let entries: any[]
  if (source.mode === 'html') {
    entries = [response.text]
  } else if (source.mode === 'rss') {
    entries = (await feed(response.text)).map((item) => {
      const description = rssText(item.description)
      const links = [
        item.link, item.guid, description, rssText(item['content:encoded']), rssText(item.content),
      ]
      const enclosures = rows(item.enclosure)
      const size = [...enclosures.map((entry) => entry?.['@_length']), item.torrent?.contentLength]
        .map(Number)
        .find((n) => Number.isSafeInteger(n) && n > 1024)
      for (const enclosure of enclosures) {
        const url = enclosure?.['@_url']
        if (url && !links.some((text) => text.includes(url))) links.push(url)
      }
      if (!links.some((text) => /magnet:\?/i.test(text))) {
        const urls = [item.link, item.guid, ...enclosures.map((entry) => entry?.['@_url'])].join(' ')
        const hash = urls.match(/(?:^|\/)show-([a-f0-9]{40})\.html(?=[?#\s]|$)/i)?.[1]
          ?? urls.match(/\/Home\/Episode\/([a-f0-9]{40})(?=[?#\s]|$)/i)?.[1]
          ?? urls.match(/(?:^|\/)([a-f0-9]{40})\.torrent(?=[?#\s]|$)/i)?.[1]
        if (hash) links.push(magnet(hash, item.title))
      }
      return { ...item, url: links.join(' '), size: size || item.size || sizeBytes(description) }
    })
  } else {
    let data = response.json()
    for (const key of (source.path || '')
      .replace(/^\$\.?/, '')
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .filter(Boolean)) {
      if (typeof data !== 'object' || data === null || !Object.hasOwn(data, key))
        throw new Problem('找不到 JSON 路径')
      data = data[key]
    }
    entries = rows(data)
  }
  if (source.pattern) {
    const { RE2JS } = await import('re2js')
    let regex
    try {
      regex = RE2JS.compile(source.pattern, RE2JS.CASE_INSENSITIVE)
    } catch {
      throw new Problem('无效的 RE2 正则')
    }
    const matches: string[] = []
    for (const item of entries.slice(0, 150)) {
      const matcher = regex.matcher(typeof item === 'string' ? item : JSON.stringify(item))
      while (matches.length < 100 && matcher.find()) matches.push(matcher.group()!)
    }
    entries = matches
  }
  const records = []
  for (const row of entries.slice(0, 150)) {
    const content =
      typeof row === 'string'
        ? row
            .replace(
              /<a\b[^>]{0,500}?href\s*=\s*["']([^"']+)["'][^>]{0,500}>([\s\S]{0,1024}?)<\/a>/gi,
              (_, href, label) => {
                const title = label.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
                return '\n' + title + ' ' + href + ' '
              }
            )
            .replace(/<[^>]{0,500}>/g, (tag) => (tag.includes('href=') ? tag : ' '))
            .replaceAll('&nbsp;', ' ')
        : row
    records.push(...extract(content, source.name))
    if (records.length >= 100) break
  }
  return records
}
