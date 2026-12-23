import type {
  AppSettings,
  Platform,
  SearchKind,
  SearchSourceConfig,
  SearchResponse,
  SearchResult,
  Sort,
  SourceTelemetry,
} from '../../../shared/types.js'
import { message, Problem } from '../../utils/http.js'
import { pansou } from './providers/pansou.js'
import { bitsearch } from './providers/bitsearch.js'
import { knaben } from './providers/knaben.js'
import { animegarden } from './providers/animegarden.js'
import { apibay } from './providers/apibay.js'
import { torznab } from './providers/torznab.js'
import { nyaa } from './providers/nyaa.js'
import { yts } from './providers/yts.js'
import { custom } from './providers/custom.js'

const adapters = { pansou, bitsearch, knaben, animegarden, apibay, torznab, nyaa, yts, custom }
type Filters = { type?: SearchKind; platform?: Platform; sort?: Sort; refresh?: boolean }
type Config = AppSettings['search']

async function aggregate(query: string, config: Config): Promise<SearchResponse> {
  const sources = config.sources.filter((x) => x.enabled)
  async function searchSource(source: SearchSourceConfig) {
    const start = Date.now()
    const status: SourceTelemetry = {
      id: source.id,
      name: source.name,
      count: 0,
      duration: 0,
      status: 'ok',
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), config.timeoutMs)
    let records: SearchResult[] = []
    try {
      records = (
        await adapters[source.provider]({
          source,
          query,
          options: {
            headers: source.headers,
            allowCredentials: true,
            signal: controller.signal,
            timeout: config.timeoutMs,
            proxy: config.proxy,
          },
        })
      ).slice(0, 100)
      status.count = records.length
    } catch (error) {
      status.error = controller.signal.aborted ? '请求超时' : message(error)
      status.status = status.error === '请求超时' ? 'timeout' : 'error'
    } finally {
      clearTimeout(timer)
      status.duration = Date.now() - start
    }
    return { records, status }
  }
  // Bound simultaneous response buffers while retaining the configured source order.
  const groups: Awaited<ReturnType<typeof searchSource>>[] = []
  let cursor = 0
  async function worker() {
    while (cursor < sources.length) {
      const index = cursor++
      groups[index] = await searchSource(sources[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, sources.length) }, worker))
  const unique = new Map<string, SearchResult>()
  for (const { records } of groups)
    for (const row of records) {
      const prev = unique.get(row.key)
      if (!prev) unique.set(row.key, row)
      else {
        prev.code ||= row.code
        prev.size ||= row.size
        prev.time ||= row.time
        if ((row.seeders ?? -1) > (prev.seeders ?? -1)) prev.seeders = row.seeders
        prev.tags = [...new Set([...prev.tags, ...row.tags])]
      }
    }
  return {
    results: Array.from(unique.values()).slice(0, 500),
    sources: groups.map((g) => g.status),
    cached: false,
  }
}

export class Aggregator {
  private cache = new Map<string, { expires: number; response: SearchResponse; bytes: number }>()
  private pending = new Map<string, Promise<SearchResponse>>()
  private bytes = 0
  private generation = 0
  clear() {
    this.cache.clear()
    this.pending.clear()
    this.generation++
    this.bytes = 0
  }
  private drop(key: string) {
    this.bytes -= this.cache.get(key)?.bytes || 0
    this.cache.delete(key)
  }
  async search(query: string, config: Config, filters: Filters = {}): Promise<SearchResponse> {
    const key = query.trim().toLowerCase()
    const hit = this.cache.get(key)
    let data: SearchResponse
    if (!filters.refresh && hit && hit.expires > Date.now()) {
      this.cache.delete(key)
      this.cache.set(key, hit)
      data = { ...hit.response, cached: true }
    } else {
      this.drop(key)
      let job = this.pending.get(key)
      if (!job) {
        if (this.pending.size >= 3) throw new Problem('搜索繁忙，请稍后重试', 429)
        const generation = this.generation
        job = aggregate(query, config)
          .then((response) => {
            if (
              generation === this.generation &&
              config.cacheSeconds &&
              response.sources.length > 0 &&
              response.sources.every((s) => s.status === 'ok')
            ) {
              const bytes = Buffer.byteLength(JSON.stringify(response))
              this.bytes += bytes
              this.cache.set(key, { response, bytes, expires: Date.now() + 1000 * config.cacheSeconds })
              while (this.cache.size > 100 || this.bytes > 8 * 1024 * 1024)
                this.drop(this.cache.keys().next().value!)
            }
            return response
          })
          .finally(() => {
            if (generation === this.generation) this.pending.delete(key)
          })
        this.pending.set(key, job)
      }
      data = await job
    }
    const results = data.results.filter(
      (r) =>
        (!filters.type || filters.type === 'all' || r.type === filters.type) &&
        (!filters.platform || filters.platform === r.platform)
    )
    const sort = filters.sort || 'relevance'
    const score = (row: SearchResult) => {
      const t = row.title.toLowerCase()
      if (sort !== 'relevance') return row[sort] || 0
      return (
        Number(t === key) * 100 +
        Number(t.includes(key)) * 10 +
        key.split(/\s+/).filter((w) => t.includes(w)).length
      )
    }
    return { ...data, results: results.sort((a, b) => score(b) - score(a)) }
  }
}
