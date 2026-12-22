import { it, expect, vi } from 'vitest'
import { Aggregator } from '../server/services/search/aggregator.js'
import { defaults } from '../server/config/store.js'
import { request } from '../server/utils/http.js'
import { mock, hash, magnet } from './mock.js'
import type { SearchSourceConfig } from '../shared/types.js'

const rss = (item: string) => '<rss version="2.0"><channel><item>' + item + '</item></channel></rss>'
const quark = 'https://pan.quark.cn/s/ab12'
const source = (
  id: string,
  url: string,
  provider: SearchSourceConfig['provider'] = 'custom'
): SearchSourceConfig => ({
  id,
  name: id,
  enabled: true,
  url,
  provider,
})
const config = (sources: SearchSourceConfig[]) => ({ ...defaults().search, sources })

it('六种适配器及自定义三种格式，合并重复链接和元数据', async () => {
  const { base, calls } = await mock(({ url }) => {
    switch (url.pathname) {
      case '/api/search':
        return { code: 0, data: { merged_by_type: { quark: [{ url: quark, note: 'Test 4K' }] } } }
      case '/q.php':
        return [{ name: 'Test', info_hash: hash, size: '2500', seeders: '3', added: '1700000000' }]
      case '/torznab':
        return rss(
          '<title>Test</title><size>2500</size><torznab:attr name="magneturl" value="' +
            magnet +
            '&amp;dn=test"/><torznab:attr name="seeders" value="12"/>'
        )
      case '/':
        return rss(
          '<title>Nyaa</title><nyaa:infoHash>' +
            'b'.repeat(40) +
            '</nyaa:infoHash><nyaa:size>4 GiB</nyaa:size><nyaa:seeders>6</nyaa:seeders>'
        )
      case '/api/v2/list_movies.json':
        return {
          data: {
            movies: [
              {
                title: 'Movie',
                torrents: [{ hash: 'c'.repeat(40), quality: '1080p', size_bytes: 1024, seeds: 22 }],
              },
            ],
          },
        }
      case '/json':
        return { data: { items: [{ title: 'other', url: quark, password: '4567' }] } }
      case '/html':
        return '<p>https://pan.baidu.com/s/Baac 密码: abcd</p>'
      case '/rss':
        return rss(
          '<title>T</title><description><![CDATA[https://drive.uc.cn/s/ABC 提取码：1234]]></description>'
        )
    }
  })
  const settings = config([
    source('pan', base, 'pansou'),
    source('bay', base, 'apibay'),
    source('nyaa', base, 'nyaa'),
    source('yts', base, 'yts'),
    { ...source('tor', base + '/torznab', 'torznab'), apiKey: 'KEY' },
    {
      ...source('rule', base + '/json?q={{query}}'),
      headers: { 'X-Test': 'abc' },
      mode: 'json',
      path: '$.data.items',
    },
    { ...source('html', base + '/html'), mode: 'html', pattern: 'https?://[^<]+' },
    { ...source('rss', base + '/rss'), mode: 'rss' },
  ])
  const agg = new Aggregator()
  const query = 'Test & 中文'
  const a = await agg.search(query, settings)
  expect(a.sources.map((s) => s.error)).toEqual(Array(8).fill(undefined))
  expect(a.results).toHaveLength(6)
  expect(a.results.find((r) => r.platform === 'quark')).toMatchObject({ code: '4567', tags: ['4K'] })
  expect(a.results.find((r) => r.platform === 'baidu')?.code).toBe('abcd')
  expect(a.results.find((r) => r.platform === 'uc')?.code).toBe('1234')
  const bay = a.results.find((r) => r.source === 'bay')!
  expect(bay).toMatchObject({ seeders: 12, time: 1700000000000, size: 2500 })
  expect(bay.url).toContain('&tr=')
  const sorted = await agg.search(query, settings, { sort: 'seeders', type: 'magnet' })
  expect(sorted.cached).toBe(true)
  expect(sorted.results.map((r) => r.seeders)).toEqual([22, 12, 6])
  expect((await agg.search(query, settings, { sort: 'size' })).results[0].size).toBe(4 * 2 ** 30)
  expect((await agg.search(query, settings, { platform: 'quark' })).results).toHaveLength(1)
  expect(calls).toHaveLength(8)
  expect(calls.find((c) => c.url.pathname === '/torznab')?.url.searchParams.get('apikey')).toBe('KEY')
  expect(calls.find((c) => c.url.pathname === '/api/search')?.url.searchParams.get('kw')).toBe(query)
  const c = calls.find((c) => c.url.pathname === '/json')!
  expect(c.headers['x-test']).toBe('abc')
  expect(c.url.searchParams.get('q')).toBe(query)
})
it('并发、相同请求合并、超时与错误隔离，避免缓存失败', async () => {
  let overlap = false
  let started = 0
  const { base, calls } = await mock(async ({ url }, res) => {
    started++
    if (url.pathname === '/slow') await new Promise((resolve) => setTimeout(resolve, 400))
    if (url.pathname === '/bad') {
      res.statusCode = 500
      return 'do not leak this'
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
    overlap = started === 3
    return [{ url: quark }]
  })
  const cfg = { ...config(['slow', 'bad', 'ok'].map((k) => source(k, base + '/' + k))), timeoutMs: 180 }
  const agg = new Aggregator()
  const [a, b] = await Promise.all([agg.search('q', cfg), agg.search('q', cfg)])
  expect(overlap).toBe(true)
  expect(calls).toHaveLength(3)
  expect(a).toEqual(b)
  expect(a.results).toHaveLength(1)
  expect(a.sources.map((s) => s.status)).toEqual(['timeout', 'error', 'ok'])
  expect(JSON.stringify(a)).not.toContain('do not leak')
  const failed = config([source('bad', base + '/bad')])
  await agg.search('x', failed)
  expect((await agg.search('x', failed)).cached).toBe(false)
  await expect(request('file:///etc/passwd')).rejects.toThrow('HTTP')
})
it('缓存遵循 TTL 和 LRU 上限，可主动失效', async () => {
  const { base } = await mock(() => [])
  const agg = new Aggregator()
  const cfg = config([source('x', base)])
  for (let i = 0; i < 100; i++) await agg.search(String(i), cfg)
  expect((await agg.search('0', cfg)).cached).toBe(true)
  await agg.search('100', cfg)
  expect((await agg.search('1', cfg)).cached).toBe(false)
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 301000)
  try {
    expect((await agg.search('0', cfg)).cached).toBe(false)
  } finally {
    now.mockRestore()
  }
  agg.clear()
  expect((await agg.search('0', cfg)).cached).toBe(false)
})

it('限制单次搜索的并发响应，按配置顺序返回，并解析 HTML 锚文本', async () => {
  let active = 0,
    max = 0
  const { base } = await mock(async () => {
    max = Math.max(++active, max)
    await new Promise((resolve) => setTimeout(resolve, 20))
    active--
    return '<a href="https://pan.quark.cn/s/123">Linux 4K</a> 提取码 a3b4'
  })
  const sources = Array.from({ length: 8 }, (_, i) => ({ ...source('s' + i, base), mode: 'html' as const }))
  const result = await new Aggregator().search('linux', config(sources))
  expect(max).toBeLessThanOrEqual(5)
  expect(result.sources.map((s) => s.id)).toEqual(sources.map((s) => s.id))
  expect(result.results[0]).toMatchObject({ title: 'Linux 4K', code: 'a3b4' })
})

it('嵌套锚文本、带属性的 RSS / Atom 节点和 Torznab GUID 解析为可读标题和链接', async () => {
  const { base } = await mock(({ url }) => {
    switch (url.pathname) {
      case '/html':
        return '<a href="' + quark + '"><span>Linux</span> <b>4K</b></a> 提取码 ab12'
      case '/rss':
        return rss('<title type="text">RSS</title><guid isPermaLink="false">https://pan.baidu.com/s/1abc</guid>')
      case '/atom':
        return '<feed><entry><title type="text">Atom</title><link rel="alternate" href="https://drive.uc.cn/s/abc"/></entry></feed>'
      case '/tor':
        return rss('<title type="text">Tor</title><guid isPermaLink="false">' + magnet + '</guid>')
    }
  })
  const result = await new Aggregator().search('x', config([
    { ...source('html', base + '/html'), mode: 'html' },
    { ...source('rss', base + '/rss'), mode: 'rss' },
    { ...source('atom', base + '/atom'), mode: 'rss' },
    source('tor', base + '/tor', 'torznab'),
  ]))
  expect(result.results).toMatchObject([
    { title: 'Linux 4K', code: 'ab12', url: quark },
    { title: 'RSS', platform: 'baidu' },
    { title: 'Atom', platform: 'uc' },
    { title: 'Tor', infoHash: hash },
  ])
})

it('JSON 路径只在对象或数组上取值', async () => {
  const { base } = await mock(() => ({ text: quark, items: [quark], missing: null }))
  const settings = config(['text[0]', 'missing.x', 'items[0]'].map((path) => ({
    ...source(path, base), path,
  })))
  const result = await new Aggregator().search('q', settings)
  expect(result.sources.map((s) => s.error)).toEqual(['找不到 JSON 路径', '找不到 JSON 路径', undefined])
  expect(result.results[0].url).toBe(quark)
})

it('仅搜索源可将 URL 凭据转为 Basic 认证，显式请求头优先', async () => {
  const { base, calls } = await mock(() => [{ url: quark }])
  const url = base.replace('://', '://alice:p%40ss@') + '/?q={{query}}'
  await expect(request(url)).rejects.toThrow('凭据')
  const agg = new Aggregator()
  const first = await agg.search('one', config([source('basic', url)]))
  expect(first.results).toHaveLength(1)
  expect(calls[0].headers.authorization).toBe('Basic ' + Buffer.from('alice:p@ss').toString('base64'))
  await agg.search('two', config([{ ...source('api', url), apiKey: 'key' }]))
  expect(calls[1].headers.authorization).toBe('Bearer key')
})
