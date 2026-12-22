import { json, Problem, endpoint } from '../../../utils/http.js'
import { extract, rows, type Provider } from './common.js'

export const pansou: Provider = async ({ source, query, options }) => {
  const url = new URL(source.url)
  if (url.pathname === '/') url.pathname = '/api/search'
  else if (url.pathname.endsWith('/api')) url.pathname = endpoint(url.pathname, '/search')
  url.searchParams.set('kw', query)
  url.searchParams.set('res', 'merge')
  if (source.apiKey) options.headers = { ...options.headers, Authorization: 'Bearer ' + source.apiKey }
  const response = await json(url, options)
  if (response.code && ![0, 200].includes(Number(response.code))) throw new Problem('聚合接口返回错误')
  const data = response.data ?? response
  const list = data.merged_by_type
    ? Object.values(data.merged_by_type).flat()
    : rows(data.results || data.list || data)
  const records = []
  for (const item of list.slice(0, 250)) {
    records.push(...extract(item, source.name))
    if (records.length >= 100) break
  }
  return records
}
