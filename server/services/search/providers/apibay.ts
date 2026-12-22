import { endpoint, json, Problem } from '../../../utils/http.js'
import { magnet, parseLinks } from '../../../utils/parser.js'
import { date, type Provider } from './common.js'

export const apibay: Provider = async ({ source, query, options }) => {
  // APIBay treats a query without ASCII words as an empty search and returns its top 100.
  const words = query.match(/[a-z0-9]+/gi)?.map((word) => word.toLowerCase())
  if (!words) return []
  const keywords = words.filter((word) => word.length >= 2)
  const list = await json(endpoint(source.url, '/q.php?q=' + encodeURIComponent(query)), options)
  if (!Array.isArray(list)) throw new Problem('APIBay 响应异常')
  return list
    .slice(0, 100)
    .filter((item) => {
      if (typeof item?.name !== 'string') return false
      const title: string = item.name.toLowerCase()
      if (keywords.length) return keywords.some((word) => title.includes(word))
      return title.split(/[^a-z0-9]+/).some((word) => words.includes(word))
    })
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
