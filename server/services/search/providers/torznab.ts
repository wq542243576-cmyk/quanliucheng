import { request } from '../../../utils/http.js'
import { magnet, parseLinks } from '../../../utils/parser.js'
import { date, feed, rows, type Provider } from './common.js'

export const torznab: Provider = async ({ source, query, options }) => {
  const url = new URL(source.url)
  for (const [k, v] of Object.entries({ t: 'search', q: query, apikey: source.apiKey }))
    if (v) url.searchParams.set(k, v)
  const items = await feed((await request(url, options)).text)
  return items.flatMap((item) => {
    const attrs = Object.fromEntries(
      rows(item['torznab:attr'] || item['newznab:attr']).map((x) => [x['@_name'], x['@_value']])
    )
    const link = [attrs.magneturl, item.link, item.enclosure?.['@_url'], item.guid].find((l) =>
      String(l).startsWith('magnet:')
    )
    return parseLinks(link || magnet(attrs.infohash, item.title), {
      title: item.title,
      source: source.name,
      size: +(item.size || item.enclosure?.['@_length'] || attrs.size),
      seeders: +attrs.seeders,
      time: date(item.pubDate),
    })
  })
}
