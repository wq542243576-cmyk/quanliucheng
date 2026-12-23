import { knabenUrl } from '../../../../shared/types.js'
import { json, Problem } from '../../../utils/http.js'
import { magnet, parseLinks } from '../../../utils/parser.js'
import { browserHeaders, date, type Provider } from './common.js'

export const knaben: Provider = async ({ source, query, options }) => {
  const response = await json(source.url || knabenUrl, {
    ...options,
    headers: browserHeaders(options.headers),
    json: { query, size: 100, order_by: 'seeders' },
  })
  const hits = response?.hits
  if (!Array.isArray(hits)) throw new Problem('Knaben 响应异常')
  return hits.slice(0, 100).flatMap((hit) => {
    if (typeof hit?.title !== 'string') return []
    const link = typeof hit.magnetUrl === 'string' && /^magnet:\?/i.test(hit.magnetUrl)
      ? hit.magnetUrl
      : magnet(hit.hash, hit.title)
    const seeders = hit.seeders ?? hit.liveSeeders
    return parseLinks(link, {
      source: source.name,
      title: hit.title,
      size: Number(hit.bytes),
      seeders: seeders == null ? undefined : Number(seeders),
      time: date(hit.date),
    })
  })
}
