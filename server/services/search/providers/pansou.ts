import { setTimeout as delay } from 'node:timers/promises'
import { mergeSearchMetadata, takeRoundRobin } from '../../../../shared/search.js'
import type { Platform, SearchResult } from '../../../../shared/types.js'
import { request, Problem, endpoint } from '../../../utils/http.js'
import { browserHeaders, extract, rows, type Provider } from './common.js'

const retryStatuses = [400, 403, ...Array.from({ length: 100 }, (_, i) => 500 + i)]
const scanLimit = 1000
const resultLimit = 100

function* candidates(list: any[]): Generator<{ item?: unknown; title?: string }> {
  for (const item of list) {
    if (!Array.isArray(item?.links)) {
      yield { item }
      continue
    }
    // Charge the container and visit its children lazily, within the same scan budget.
    yield {}
    const title = item.title || item.note || item.name
    for (let i = 0; i < Math.min(item.links.length, 100); i++) {
      const link = item.links[i]
      yield { item: Array.isArray(link?.links) ? undefined : link, title }
    }
  }
}

function candidateGroups(data: any) {
  const merged = data.merged_by_type
  if (!merged) return [candidates(rows(data.results || data.list || data))]
  const groups = []
  if (Array.isArray(merged.magnet) && merged.magnet.length) groups.push(candidates(merged.magnet))
  for (const type in merged) {
    if (groups.length === scanLimit) break
    if (type === 'magnet' || !Object.hasOwn(merged, type)) continue
    const list = merged[type]
    if (Array.isArray(list) && list.length) groups.push(candidates(list))
  }
  return groups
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
  const groups = new Map<Platform, Map<string, SearchResult>>([['magnet', new Map()]])
  const include = (platform: Platform, key: string) => {
    const group = groups.get(platform)
    return !group || group.size < resultLimit || group.has(key)
  }
  let pending = candidateGroups(data)
  let scanned = 0
  scan: while (pending.length) {
    const remaining: typeof pending = []
    for (const groupCandidates of pending) {
      const candidate = groupCandidates.next()
      if (candidate.done) continue
      remaining.push(groupCandidates)
      const { item, title } = candidate.value
      for (const row of extract(item, source.name, title, include)) {
        let group = groups.get(row.platform)
        if (!group) groups.set(row.platform, (group = new Map()))
        const previous = group.get(row.key)
        if (previous) group.set(row.key, mergeSearchMetadata(previous, row))
        else if (group.size < resultLimit) group.set(row.key, row)
      }
      if (++scanned === scanLimit) break scan
    }
    pending = remaining
  }
  return takeRoundRobin([...groups.values()].map((group) => [...group.values()]), resultLimit)
}
