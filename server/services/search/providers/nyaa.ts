import { endpoint, request } from '../../../utils/http.js'
import { magnet, parseLinks, sizeBytes } from '../../../utils/parser.js'
import { date, feed, type Provider } from './common.js'

export const nyaa: Provider = async ({ source, query, options }) => {
  const items = await feed(
    (await request(endpoint(source.url, '/?page=rss&q=' + encodeURIComponent(query)), options)).text
  )
  return items.flatMap((item) =>
    parseLinks(magnet(item['nyaa:infoHash'], item.title), {
      title: item.title,
      source: source.name,
      seeders: +item['nyaa:seeders'],
      size: sizeBytes(item['nyaa:size'] || ''),
      time: date(item.pubDate),
    })
  )
}
