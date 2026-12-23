import type { Platform, SearchKind, SearchResult, Sort } from './types.js'

export type SearchFilters = { type?: SearchKind; platform?: Platform; sort?: Sort }

export function filterSearchResults(
  results: readonly SearchResult[],
  query: string,
  { type, platform, sort = 'relevance' }: SearchFilters
) {
  const key = query.trim().toLowerCase()
  const words = key.split(/\s+/)
  const score = (row: SearchResult) => {
    if (sort !== 'relevance') return row[sort] || 0
    const title = row.title.toLowerCase()
    return Number(title === key) * 100 + Number(title.includes(key)) * 10 +
      words.filter((word) => title.includes(word)).length
  }
  return results
    .filter((row) => (!type || type === 'all' || row.type === type) && (!platform || platform === row.platform))
    .sort((a, b) => score(b) - score(a))
}

export function mergeSearchMetadata(first: SearchResult, next: SearchResult): SearchResult {
  return {
    ...first,
    code: first.code || next.code,
    size: first.size || next.size,
    time: first.time || next.time,
    seeders: (next.seeders ?? -1) > (first.seeders ?? -1) ? next.seeders : first.seeders,
    tags: [...new Set([...first.tags, ...next.tags])],
  }
}

export function takeRoundRobin<T>(groups: readonly (readonly T[])[], limit: number) {
  const results: T[] = []
  for (let i = 0; results.length < limit; i++) {
    const before = results.length
    for (const group of groups) {
      if (i < group.length) results.push(group[i])
      if (results.length === limit) return results
    }
    if (results.length === before) break
  }
  return results
}
