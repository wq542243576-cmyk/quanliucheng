import { bitsearchUrl } from '../../../../shared/types.js'
import { endpoint, Problem, request } from '../../../utils/http.js'
import { parseLinks, sizeBytes } from '../../../utils/parser.js'
import { browserHeaders, date, decodeHtml, type Context, type Provider } from './common.js'

async function searchPage({ source, query, options }: Context, page: 1 | 2) {
  const path = '/search?q=' + encodeURIComponent(query) + (page === 2 ? '&page=2' : '')
  const url = endpoint(source.url || bitsearchUrl, path)
  let response = await request(url, {
    ...options,
    headers: browserHeaders(options.headers),
    redirect: 'manual',
    acceptStatuses: [301, 302, 307, 308],
  })
  if (response.status >= 300) {
    // Only the official site's move is allowed. Never forward custom headers across origins.
    const target = endpoint('https://bitsearch.eu', path)
    if (url !== endpoint(bitsearchUrl, path) || response.headers.get('location') !== target)
      throw new Problem('Bitsearch 重定向地址不受支持，请填写最终地址', 502)
    response = await request(target, { ...options, headers: browserHeaders() })
  }

  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
  const cards = response.text.split(/<div\b[^>]*\btorrent-result-card\b[^>]*>/i, 101).slice(1)
  const results = cards.flatMap((card) => {
    // Desktop and mobile actions repeat the same magnet inside each card.
    const href = card.match(/\bhref\s*=\s*["'](magnet:\?[^"']+)["']/i)?.[1]
    if (!href) return []
    const heading = card.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)
    const title = heading ? decodeHtml(heading[1].replace(/<[^>]+>/g, '')).trim() : undefined
    const meta = card.slice(heading ? heading.index! + heading[0].length : 0)
    const stats = decodeHtml(meta.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
    const seeds = meta.match(/data-swarm-field=["']seeders["'][^>]*>\s*([\d,]+)/i)?.[1]
      ?? stats.match(/([\d,]{1,15})\s*seeders?\b/i)?.[1]
    const [result] = parseLinks(decodeHtml(href), {
      source: source.name,
      title,
      size: sizeBytes(stats),
      seeders: seeds ? Number(seeds.replaceAll(',', '')) : undefined,
      time: date(stats.match(/\b(?:\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/)?.[0]),
    })
    if (result?.type !== 'magnet') return []
    result.title = result.title.replace(/^\[bitsearch\.(?:to|eu)\]\s*/i, '')
    return words.some((word) => result.title.toLowerCase().includes(word)) ? [result] : []
  })
  return { results, cardCount: cards.length }
}

export const bitsearch: Provider = async (ctx) => {
  const { results, cardCount } = await searchPage(ctx, 1)
  if (cardCount >= 15 && !ctx.options.signal.aborted) {
    // Page two shares the source deadline. Keep page one if it fails or times out.
    const second = await searchPage(ctx, 2).catch(() => null)
    if (second) results.push(...second.results)
  }
  const seen = new Set<string>()
  return results.filter((row) => {
    if (seen.has(row.key)) return false
    seen.add(row.key)
    return true
  }).slice(0, 40)
}
