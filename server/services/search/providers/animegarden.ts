import { animegardenUrl } from '../../../../shared/types.js'
import { json, Problem } from '../../../utils/http.js'
import { parseLinks } from '../../../utils/parser.js'
import { browserHeaders, date, type Provider } from './common.js'

export const animegarden: Provider = async ({ source, query, options }) => {
  const response = await json(source.url || animegardenUrl, {
    ...options,
    headers: browserHeaders(options.headers),
    json: { include: [query], page: 1, pageSize: 50 },
  })
  const resources = response?.resources
  if (!Array.isArray(resources)) throw new Problem('AnimeGarden 响应异常')
  return resources.slice(0, 50).flatMap((item) => {
    if (typeof item?.magnet !== 'string' || !/^magnet:\?/i.test(item.magnet)) return []
    return parseLinks(item.magnet, {
      source: source.name,
      title: item.title,
      size: Number(item.size),
      time: date(item.createdAt || item.publishDate),
    })
  })
}
