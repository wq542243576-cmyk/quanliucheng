import { endpoint, json, Problem } from '../../../utils/http.js'
import { magnet, parseLinks } from '../../../utils/parser.js'
import { date, type Provider } from './common.js'

export const apibay: Provider = async ({ source, query, options }) => {
  const list = await json(endpoint(source.url, '/q.php?q=' + encodeURIComponent(query)), options)
  if (!Array.isArray(list)) throw new Problem('APIBay 响应异常')
  return list
    .slice(0, 100)
    .flatMap((item) =>
      item.id === '0' || /^0+$/.test(item.info_hash)
        ? []
        : parseLinks(magnet(item.info_hash, item.name), {
            title: item.name,
            source: source.name,
            size: +item.size,
            seeders: +item.seeders,
            time: date(item.added),
          })
    )
}
