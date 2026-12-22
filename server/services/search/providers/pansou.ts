import { setTimeout as delay } from 'node:timers/promises'
import { request, Problem, endpoint } from '../../../utils/http.js'
import { browserHeaders, extract, rows, type Provider } from './common.js'

const retryStatuses = [400, 403, ...Array.from({ length: 100 }, (_, i) => 500 + i)]

function interleave({ magnet, ...other }: Record<string, unknown>) {
  const groups = [magnet, ...Object.values(other)].filter(Array.isArray)
  const items = []
  for (let index = 0; ; index++) {
    const before = items.length
    for (const group of groups) {
      if (index < group.length) items.push(group[index])
      if (items.length === 250) return items
    }
    if (items.length === before) return items
  }
}

export const pansou: Provider = async ({ source, query, options }) => {
  const url = new URL(source.url)
  if (url.pathname === '/') url.pathname = '/api/search'
  else if (url.pathname.endsWith('/api')) url.pathname = endpoint(url.pathname, '/search')
  url.searchParams.set('kw', query)
  url.searchParams.set('res', 'merge')
  const headers = browserHeaders(options.headers)
  if (source.apiKey) headers.set('Authorization', 'Bearer ' + source.apiKey)
  let result = await request(url, { ...options, headers, acceptStatuses: retryStatuses })
  if (result.status >= 400) {
    await delay(300, undefined, { signal: options.signal })
    result = await request(url, { ...options, headers })
  }
  const response = result.json()
  if (response.code && ![0, 200].includes(Number(response.code))) throw new Problem('聚合接口返回错误')
  const data = response.data ?? response
  const list = data.merged_by_type
    ? interleave(data.merged_by_type)
    : rows(data.results || data.list || data).slice(0, 250)
  const records = []
  for (const item of list) {
    records.push(...extract(item, source.name))
    if (records.length >= 100) break
  }
  return records
}
