import { it, expect, vi } from 'vitest'
import { Aggregator } from '../server/services/search/aggregator.js'
import { defaults } from '../server/config/store.js'
import { request } from '../server/utils/http.js'
import { validate } from '../server/utils/security.js'
import { mock, hash, magnet } from './mock.js'
import { recommendedSearchUpdate, type SearchSourceConfig } from '../shared/types.js'
import { filterSearchResults } from '../shared/search.js'
import { parseLinks } from '../server/utils/parser.js'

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

it('首次配置启用十三个来源，三个按需开启，支持 PANSOU_URL', () => {
  vi.stubEnv('PANSOU_URL', 'http://pansou:8888/api/search')
  try {
    const { sources, timeoutMs } = defaults().search
    expect(timeoutMs).toBe(15000)
    expect(sources.filter((s) => s.enabled).map((s) => s.name)).toEqual([
      'PanSou', 'Bitsearch', 'Knaben', 'ACGNX', 'ACG.RIP', 'Kisssub', 'Yuneu 云盘搜',
      'AnimeGarden', 'Mikan 蜜柑', 'ACGNX 全球', 'Comicat 漫猫', 'MioBT', 'APIBay',
    ])
    expect(sources.filter((s) => !s.enabled).map((s) => s.id)).toEqual(['nyaa', 'yts', 'torznab'])
    expect(sources[0].url).toBe('http://pansou:8888/api/search')
    expect(sources.find((s) => s.provider === 'bitsearch')?.url).toBe('https://bitsearch.to')
    expect(sources.find((s) => s.provider === 'knaben')?.url).toBe('https://api.knaben.org/v1')
    expect(sources.find((s) => s.provider === 'animegarden')?.url).toBe('https://api.animes.garden/resources')
    expect(sources.find((s) => s.name === 'ACG.RIP')).toMatchObject({
      provider: 'custom', mode: 'rss', url: 'https://acg.rip/.xml?term={{query}}',
    })
  } finally {
    vi.unstubAllEnvs()
  }
})

it('推荐源合并保留停用项、镜像、同地址来源及较长超时，重复补充无变化', () => {
  const sources = [
    { ...source('mirror', 'https://example.org', 'bitsearch'), enabled: false, apiKey: 'test-key', headers: { Authorization: 'test-header' } },
    { ...source('acgrip', 'https://example.org/rss'), enabled: false },
    { ...source('own', 'https://www.kisssub.org/rss-{{query}}.xml'), mode: 'rss' as const },
  ]
  const { missing, patch } = recommendedSearchUpdate({ sources, timeoutMs: '6000' })
  expect(missing.map((s) => s.id)).toEqual([
    'knaben', 'acgnx', 'yuneu', 'animegarden', 'mikan', 'acgnx-global', 'comicat', 'miobt',
  ])
  expect(patch).toEqual({ sources: [...sources, ...missing], timeoutMs: 15000 })
  expect(recommendedSearchUpdate({ ...patch, timeoutMs: 20000 })).toMatchObject({
    missing: [], patch: { sources: patch.sources, timeoutMs: 20000 },
  })
})

it('推荐源补充和配置校验均允许 48 个来源，拒绝第 49 个', () => {
  const settings = defaults()
  const extra = Array.from({ length: 32 }, (_, i) => source('extra' + i, 'https://example.org/' + i))
  settings.search.sources.push(...extra)
  expect(recommendedSearchUpdate(settings.search).error).toBe('')
  expect(validate(settings).search.sources).toHaveLength(48)
  settings.search.sources.push(source('overflow', 'https://example.org/overflow'))
  expect(recommendedSearchUpdate(settings.search).error).toContain('48')
  expect(() => validate(settings)).toThrow('设置格式错误')
})

it('Bitsearch 按卡片解码实体和 dn，提取元数据并忽略重复按钮、无关标题与无效磁力', async () => {
  const href = 'magnet:?xt&#x3D;urn:btih:' + hash + '&amp;dn&#61;test&amp;tr&#x3d;udp%3A%2F%2Ftracker'
  const { base, calls } = await mock(() => [
    '<div class="torrent-result-card bg-white"><h3><a>剑来 &quot;4K&quot; &amp; HDR</a></h3>',
    '<span>2.5 GiB</span><span>10/24/2024</span>',
    '<span data-swarm-field="seeders">1,234</span><span>seeders</span>',
    '<a href="' + href + '">Magnet</a><a href="' + href + '">Mobile</a></div>',
    '<div class="torrent-result-card"><span>0 seeders</span><a href="magnet:?xt=urn:btih:' +
      'b'.repeat(40) + '&amp;dn=%5Bbitsearch.to%5D+' + encodeURIComponent('剑来 第二季') + '">下载</a></div>',
    '<div class="torrent-result-card"><h3>热门榜</h3><a href="magnet:?xt=urn:btih:' + 'c'.repeat(40) + '"></a></div>',
    '<div class="torrent-result-card"><h3>剑来</h3><a href="magnet:?xt=urn:btih:bad"></a></div>',
  ].join(''))
  const cfg = config([source('bitsearch', base, 'bitsearch')])
  const agg = new Aggregator()
  const result = await agg.search('剑来 & test', cfg)
  expect(calls[0].url.pathname).toBe('/search')
  expect(calls[0].url.searchParams.get('q')).toBe('剑来 & test')
  expect(calls[0].headers['user-agent']).toContain('Mozilla')
  expect(result.sources[0].count).toBe(2)
  expect(result.results).toMatchObject([
    {
      title: '剑来 "4K" & HDR', infoHash: hash, url: magnet + '&dn=test&tr=udp%3A%2F%2Ftracker',
      size: 2.5 * 1024 ** 3, seeders: 1234, time: Date.parse('10/24/2024'),
    },
    { title: '剑来 第二季', seeders: 0, infoHash: 'b'.repeat(40) },
  ])
  expect((await agg.search('无匹配', cfg)).results).toEqual([])
  expect(calls).toHaveLength(2)
})

function bitsearchCards(start: number, count = 20) {
  return Array.from({ length: count }, (_, i) => {
    const id = (start + i).toString(16).padStart(40, '0')
    return `<div class="torrent-result-card"><h3>剑来 test ${start + i}</h3><a href="magnet:?xt=urn:btih:${id}"></a></div>`
  }).join('')
}

it('Bitsearch 按原关键词拉取第二页，按 infoHash 去重后统计并保留前 40 条', async () => {
  const { base, calls } = await mock(({ url }) =>
    url.searchParams.get('page') === '2' ? bitsearchCards(19, 23) : bitsearchCards(1)
  )
  const result = await new Aggregator().search('剑来 & test', config([source('bit', base, 'bitsearch')]))
  expect(calls.map((c) => Object.fromEntries(c.url.searchParams))).toEqual([
    { q: '剑来 & test' }, { q: '剑来 & test', page: '2' },
  ])
  expect(result.sources[0]).toMatchObject({ count: 40, status: 'ok' })
  expect(result.results.map((r) => r.title)).toEqual(Array.from({ length: 40 }, (_, i) => '剑来 test ' + (i + 1)))
})

it('Bitsearch 第二页出错仍保留第一页成功结果', async () => {
  const { base, calls } = await mock(({ url }, res) => {
    if (!url.searchParams.has('page')) return bitsearchCards(1, 15)
    res.statusCode = 503
    return 'busy'
  })
  const result = await new Aggregator().search('test', config([source('bit', base, 'bitsearch')]))
  expect(calls).toHaveLength(2)
  expect(result.sources[0]).toMatchObject({ count: 15, status: 'ok' })
  expect(result.results).toHaveLength(15)
})

it('Bitsearch 仅接受已知站点同路径跳转，跨站不转发请求头', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, {
    status: 301, headers: { location: 'https://bitsearch.eu/search?q=test' },
  })).mockResolvedValueOnce(new Response(bitsearchCards(1))).mockResolvedValueOnce(new Response(null, {
    status: 301, headers: { location: 'https://bitsearch.eu/search?q=test&page=2' },
  })).mockResolvedValueOnce(new Response(bitsearchCards(21))).mockResolvedValueOnce(new Response(null, {
    status: 301, headers: { location: 'https://example.org/search?q=other' },
  }))
  vi.stubGlobal('fetch', fetch)
  try {
    const cfg = config([{ ...source('bitsearch', '', 'bitsearch'), headers: { Authorization: 'secret' } }])
    const agg = new Aggregator()
    expect((await agg.search('test', cfg)).sources[0]).toMatchObject({ status: 'ok', count: 40 })
    expect(String(fetch.mock.calls[0][0])).toBe('https://bitsearch.to/search?q=test')
    expect(fetch.mock.calls[0][1].redirect).toBe('manual')
    expect(String(fetch.mock.calls[1][0])).toBe('https://bitsearch.eu/search?q=test')
    expect(fetch.mock.calls[1][1].headers.has('authorization')).toBe(false)
    expect(String(fetch.mock.calls[3][0])).toBe('https://bitsearch.eu/search?q=test&page=2')
    expect(fetch.mock.calls[3][1].headers.has('authorization')).toBe(false)
    expect((await agg.search('other', cfg)).sources[0].status).toBe('error')
    expect(fetch).toHaveBeenCalledTimes(5)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('APIBay 纯中文不发请求，过滤热门榜，单字符只匹配完整词', async () => {
  const { base, calls } = await mock(() =>
    ['You.Can.See.Everything', 'The Odyssey', 'Sword.of.Coming', 'X-Men', 'Extra'].map((name, i) => ({
      name, info_hash: String(i + 1).repeat(40),
    }))
  )
  const agg = new Aggregator()
  const cfg = config([source('bay', base, 'apibay')])
  expect((await agg.search('剑来', cfg)).results).toEqual([])
  expect((await agg.search('《飞驰人生》', cfg)).results).toEqual([])
  expect(calls).toHaveLength(0)
  const mixed = await agg.search('剑来 SWORD missing X', cfg)
  expect(mixed.results.map((r) => r.title)).toEqual(['Sword.of.Coming'])
  expect((await agg.search('x', cfg)).results.map((r) => r.title)).toEqual(['X-Men'])
  expect(calls).toHaveLength(2)
})

it('Knaben POST 中文查询，优先使用磁力链接并支持哈希和实时做种数', async () => {
  const { base, calls } = await mock(() => ({
    hits: [
      { title: '剑来 4K', magnetUrl: magnet, bytes: 4096, seeders: 0, liveSeeders: 9, date: '2026-01-01' },
      { title: '剑来 1080p', hash: 'b'.repeat(40), liveSeeders: 8 },
      { title: '剑来', hash: 'invalid' },
      ...Array.from({ length: 96 }, () => ({ title: '剑来', hash: 'invalid' })),
      { title: '剑来 720p', hash: 'c'.repeat(40) },
    ],
  }))
  const result = await new Aggregator().search('剑来', config([source('knaben', base + '/v1', 'knaben')]))
  expect(calls[0]).toMatchObject({
    method: 'POST', body: { query: '剑来', size: 100, order_by: 'seeders' },
  })
  expect(calls[0].url.pathname).toBe('/v1')
  expect(calls[0].headers['user-agent']).toContain('Mozilla')
  expect(result.results).toMatchObject([
    { title: '剑来 4K', url: magnet, infoHash: hash, size: 4096, seeders: 0, time: Date.parse('2026-01-01') },
    { title: '剑来 1080p', infoHash: 'b'.repeat(40), seeders: 8 },
    { title: '剑来 720p', infoHash: 'c'.repeat(40) },
  ])
})

it('Yuneu 通过 data.items 解析分享链接、提取码和 times', async () => {
  const { base, calls } = await mock(() => ({
    data: { items: [{ title: '剑来', url: quark, times: '2026-12-21', code: 'q123' }] },
  }))
  const yuneu = defaults().search.sources.find((s) => s.id === 'yuneu')!
  const result = await new Aggregator().search('剑来', config([{
    ...yuneu, url: yuneu.url.replace('https://so.yuneu.com', base),
  }]))
  expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({ title: '剑来', page_size: '50', limit: '50' })
  expect(result.results).toMatchObject([
    { title: '剑来', url: quark, code: 'q123', time: Date.parse('2026-12-21') },
  ])
})

it('AnimeGarden POST 查询，归一化 Base32 和 hex 磁力并保留精确字节数和发布时间', async () => {
  const createdAt = '2026-05-09T14:19:00.000Z'
  const publishDate = '2026-05-08T00:00:00Z'
  const base32 = 'magnet:?xt=urn:btih:AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH'
  const hex = 'magnet:?xt=urn:btih:' + 'B'.repeat(40)
  const { base, calls } = await mock(() => ({
    resources: [
      { title: '剑来 4K', magnet: base32, size: 14817636352, createdAt, publishDate },
      { title: '剑来 1080P', magnet: hex, size: '4294967297', publishDate },
      { title: '无效磁力', magnet: 'magnet:?xt=urn:btih:bad' },
    ],
  }))
  const result = await new Aggregator().search('剑来', config([source('garden', base, 'animegarden')]))
  expect(calls[0]).toMatchObject({
    method: 'POST', body: { include: ['剑来'], page: 1, pageSize: 50 },
  })
  expect(calls[0].headers['user-agent']).toContain('Mozilla')
  expect(result.results).toMatchObject([
    { title: '剑来 4K', url: base32, infoHash: hash, size: 14817636352, time: Date.parse(createdAt) },
    { title: '剑来 1080P', url: hex, infoHash: 'b'.repeat(40), size: 4294967297, time: Date.parse(publishDate) },
  ])
})

it('Mikan 从详情或种子附件生成磁力，优先使用精确字节数，忽略占位长度并读取 torrent.pubDate', async () => {
  const published = '2026-05-09T22:18:33.438'
  const { base, calls } = await mock(() => rss(
    '<title>剑来 4K</title><link>https://mikanani.me/Home/Episode/' + hash + '</link>' +
    '<description>25.07 GB</description><torrent xmlns="https://mikanani.me/0.1/">' +
    '<contentLength>26918707200</contentLength><pubDate>' + published + '</pubDate></torrent>' +
    '<enclosure length="1" url="https://mikanani.me/Download/file.torrent"/>' +
    '</item><item><title>剑来 1080P</title><description>4 GB</description>' +
    '<enclosure length="4294967297" url="https://mikanani.me/Download/20260509/' +
    'B'.repeat(40) + '.torrent?download=1"/>' +
    '</item><item><title>剑来 720P</title><description>2 GB</description>' +
    '<enclosure length="1" url="https://mikanani.me/Download/' + 'c'.repeat(40) + '.torrent"/>'
  ))
  const mikan = defaults().search.sources.find((s) => s.id === 'mikan')!
  const result = await new Aggregator().search('剑来', config([{
    ...mikan, url: mikan.url.replace('https://mikanani.me', base),
  }]))
  expect(calls[0].url.searchParams.get('searchstr')).toBe('剑来')
  expect(result.results).toMatchObject([
    { title: '剑来 4K', infoHash: hash, size: 26918707200, time: Date.parse(published) },
    { title: '剑来 1080P', infoHash: 'b'.repeat(40), size: 4294967297 },
    { title: '剑来 720P', infoHash: 'c'.repeat(40), size: 2 * 1024 ** 3 },
  ])
})

it('ACG.RIP RSS 从 HTML 描述中提取完整链接及提取码，忽略截断的锚文本', async () => {
  const { base, calls } = await mock(() => rss(
    '<title>剑来 第2季</title><link>https://acg.rip/t/123</link><description>' +
    '&lt;a href="' + quark + '"&gt;夸克&lt;/a&gt;&amp;nbsp;提取码：&lt;b&gt;q123&lt;/b&gt;&lt;br&gt;' +
    '&lt;a href="https://pan.baidu.com/s/1test?pwd=b234"&gt;https://pan.baidu.com/s/1t...' +
    '</description>'
  ))
  const acg = defaults().search.sources.find((s) => s.name === 'ACG.RIP')!
  const result = await new Aggregator().search('剑来', config([{
    ...acg, url: acg.url.replace('https://acg.rip', base),
  }]))
  expect(calls[0].url.searchParams.get('term')).toBe('剑来')
  expect(result.results).toMatchObject([
    { title: '剑来 第2季', url: quark, code: 'q123' },
    { title: '剑来 第2季', url: 'https://pan.baidu.com/s/1test?pwd=b234', code: 'b234' },
  ])
})

it('ACGNX 保留 RSS 附件、描述中的磁力及体积、标题、日期，已有磁力时不拼详情页哈希', async () => {
  const published = 'Sat, 09 May 2026 22:19:00 +0800'
  const { base, calls } = await mock(() => rss(
    '<title><![CDATA[剑来 4K]]></title><pubDate>' + published + '</pubDate>' +
    '<link>https://share.acgnx.se/show-' + 'f'.repeat(40) + '.html</link>' +
    '<description><![CDATA[<b>全集</b> | 23.3GB | <a href="' + quark + '">夸克</a>]]></description>' +
    '<enclosure url="https://example.org/file"/><enclosure url="' + magnet + '&amp;dn=test"/>' +
    '</item><item><title>剑来 1080P</title><description><![CDATA[' +
    '<a href="magnet:?xt=urn:btih:' + 'b'.repeat(40) + '">下载</a>]]></description>'
  ))
  const acgnx = defaults().search.sources.find((s) => s.id === 'acgnx')!
  const result = await new Aggregator().search('剑来', config([{
    ...acgnx, url: acgnx.url.replace('https://share.acgnx.se', base),
  }]))
  expect(calls[0].url.searchParams.get('keyword')).toBe('剑来')
  const meta = { title: '剑来 4K', time: Date.parse(published), size: Math.round(23.3 * 1024 ** 3) }
  expect(result.results).toMatchObject([
    { ...meta, url: quark },
    { ...meta, infoHash: hash, url: magnet + '&dn=test' },
    { title: '剑来 1080P', infoHash: 'b'.repeat(40) },
  ])
})

it('Kisssub 从 link 或 guid 生成磁力，同时保留网盘链接和提取码，忽略非种子页', async () => {
  const { base, calls } = await mock(() => rss(
    '<title>剑来 第2季</title><guid isPermaLink="true">http://www.kisssub.org/show-' +
    hash.toUpperCase() + '.html</guid><description><![CDATA[<a href="' + quark + '">' + quark + '</a>' +
    '<p>度盘：<a href="https://pan.baidu.com/s/1test?pwd=6666">度盘</a></p>]]></description>' +
    '</item><item><title>剑来 第1季</title><link>http://www.kisssub.org/show-' + 'a'.repeat(40) + '.html</link>' +
    '</item><item><link>http://www.kisssub.org/user-' + 'c'.repeat(40) + '.html</link>'
  ))
  const kisssub = defaults().search.sources.find((s) => s.id === 'kisssub')!
  const result = await new Aggregator().search('剑来', config([{
    ...kisssub, url: kisssub.url.replace('https://www.kisssub.org', base),
  }]))
  expect(decodeURIComponent(calls[0].url.pathname)).toBe('/rss-剑来.xml')
  expect(result.results).toMatchObject([
    { title: '剑来 第2季', url: quark },
    { title: '剑来 第2季', platform: 'baidu', code: '6666' },
    { title: '剑来 第2季', infoHash: hash },
    { title: '剑来 第1季', infoHash: 'a'.repeat(40) },
  ])
  expect(new URL(result.results[2].url).searchParams.get('dn')).toBe('剑来 第2季')
})

it('PanSou 大分类超过采样上限时，磁力优先并轮流保留各网盘', async () => {
  const group = (host: string) => Array.from({ length: 1500 }, (_, i) => ({
    url: 'https://' + host + '/s/id' + i, note: '剑来',
  }))
  const { base } = await mock(() => ({
    data: { merged_by_type: {
      quark: group('pan.quark.cn'), baidu: group('pan.baidu.com'), uc: [],
      magnet: [{ url: magnet, note: '剑来' }, { url: magnet.replace(hash, 'a'.repeat(40)), note: '剑来' }],
    } },
  }))
  const { results } = await new Aggregator().search('剑来', config([source('pan', base, 'pansou')]))
  expect(results).toHaveLength(100)
  expect(results.slice(0, 6).map((r) => r.platform)).toEqual(['magnet', 'quark', 'baidu', 'magnet', 'quark', 'baidu'])
  expect(results.filter((r) => r.platform === 'quark')).toHaveLength(49)
  expect(results.filter((r) => r.platform === 'baidu')).toHaveLength(49)
})

it('PanSou 在采样前合并重复候选，保留跨平台轮取及靠后的有效候选', async () => {
  const { base } = await mock(() => ({ data: { merged_by_type: {
    quark: [
      ...Array.from({ length: 280 }, () => ({ url: quark, note: '剑来 4K' })),
      { url: quark + '?pwd=abcd', note: '剑来 HDR', size: '2 GB' },
      { url: 'https://pan.quark.cn/s/next', note: '剑来 4K' },
    ],
    baidu: [{ url: 'https://pan.baidu.com/s/1other', note: '剑来 4K' }],
    magnet: [
      { url: magnet, note: '剑来 4K', seeders: 1 },
      { url: magnet.replace(hash, hash.toUpperCase()), note: '剑来 HDR', seeders: 7 },
    ],
  } } }))
  const { results, sources } = await new Aggregator().search('剑来', config([source('pan', base, 'pansou')]))
  expect(sources[0].count).toBe(4)
  expect(results).toMatchObject([
    { platform: 'magnet', seeders: 7, tags: ['4K', 'HDR'] },
    { url: quark, code: 'abcd', size: 2 * 1024 ** 3, tags: ['4K', 'HDR'] },
    { platform: 'baidu' },
    { shareId: 'next' },
  ])
})

it.each(['list', 'results'])('PanSou 扁平 %s 的预算计入无效项和重复项，已满平台仍补充元数据', async (field) => {
  const list = [
    ...Array.from({ length: 281 }, () => ({ url: quark, note: '剑来 4K' })),
    ...Array.from({ length: 99 }, (_, i) => ({ url: 'https://pan.quark.cn/s/id' + i, note: '剑来 4K' })),
    ...Array.from({ length: 619 }, (_, i) => i % 2 ? null : quark),
    {
      url: 'https://pan.quark.cn/s/full ' + quark + '?pwd=abcd https://pan.baidu.com/s/1boundary',
      note: '剑来 HDR',
      size: '2 GB',
    },
    { url: magnet, note: '剑来' },
  ]
  const { base } = await mock(() => ({ data: { [field]: list } }))
  const { results } = await new Aggregator().search('剑来', config([source('pan', base, 'pansou')]))
  expect(results).toHaveLength(100)
  expect(results[0]).toMatchObject({ url: quark, code: 'abcd', size: 2 * 1024 ** 3, tags: ['4K', 'HDR'] })
  expect(results[1]).toMatchObject({ platform: 'baidu', shareId: '1boundary' })
  expect(results.some((r) => r.platform === 'magnet')).toBe(false)
})

it('PanSou 分组共享扫描预算，按轮计入内嵌链接和无效项', async () => {
  const { base } = await mock(() => ({ data: { merged_by_type: {
    quark: [
      ...Array.from({ length: 4 }, () => ({ links: Array(100).fill(null) })),
      {
        note: '剑来 HDR',
        links: [...Array(94).fill(null), quark, 'https://pan.quark.cn/s/outside'],
      },
    ],
    magnet: [...Array(499).fill(null), { url: magnet, note: '剑来' }, { url: magnet.replace(hash, 'a'.repeat(40)) }],
  } } }))
  const { results } = await new Aggregator().search('剑来', config([source('pan', base, 'pansou')]))
  expect(results).toMatchObject([
    { url: magnet },
    { url: quark, title: '剑来 HDR', tags: ['HDR'] },
  ])
})

it('聚合先统一去重并合并元数据，超过 500 条按来源轮取，较少时沿用配置顺序', async () => {
  const { base } = await mock(({ url }) => {
    const id = Number(url.pathname.slice(1))
    return [
      { title: id ? '样本 HDR' : '样本 4K', url: quark, code: id ? 'abcd' : '' },
      ...Array.from({ length: 99 }, (_, n) => ({
        title: '样本 4K', url: 'https://pan.quark.cn/s/s' + id + '-' + n,
      })),
    ]
  })
  const sources = Array.from({ length: 6 }, (_, i) => source(String(i), base + '/' + i))
  const small = await new Aggregator().search('样本', config(sources.slice(0, 5)))
  expect(small.results).toHaveLength(496)
  expect(small.results.slice(0, 100).every((r) => r.source === '0')).toBe(true)
  const large = await new Aggregator().search('样本', config(sources))
  expect(large.results).toHaveLength(500)
  expect(new Set(large.results.map((r) => r.key)).size).toBe(500)
  expect(large.results.slice(0, 6).map((r) => r.source)).toEqual(['0', '1', '2', '3', '4', '5'])
  expect(large.results[0]).toMatchObject({ url: quark, title: '样本 4K', code: 'abcd', tags: ['4K', 'HDR'] })
  expect(large.sources.map((s) => s.count)).toEqual(Array(6).fill(100))
  for (const s of sources) expect(large.results.filter((r) => r.source === s.name).length).toBeGreaterThanOrEqual(83)
})

it('共享分类、平台和四种排序保留原结果及同分条目的顺序', () => {
  const [drive] = parseLinks(quark, { title: 'test', size: 400, time: 3 })
  const [a] = parseLinks(magnet, { title: 'test two', seeders: 5, time: 2 })
  const [b] = parseLinks(magnet.replace(hash, 'c'.repeat(40)), { title: 'test one', seeders: 9, size: 800 })
  const items = Object.freeze([a, b, drive])
  expect(filterSearchResults(items, ' TEST ', {})).toEqual([drive, a, b])
  expect(filterSearchResults(items, 'test', { type: 'magnet', sort: 'seeders' })).toEqual([b, a])
  expect(filterSearchResults(items, 'test', { sort: 'size' })).toEqual([b, drive, a])
  expect(filterSearchResults(items, 'test', { sort: 'time' })).toEqual([drive, a, b])
  expect(filterSearchResults(items, 'test', { type: 'all', platform: 'quark' })).toEqual([drive])
  expect(items).toEqual([a, b, drive])
})

it('PanSou 遇瞬时 400 重试一次，两次都携带浏览器请求头和鉴权', async () => {
  let first = true
  const { base, calls } = await mock((_, res) => {
    if (first) {
      first = false
      res.statusCode = 400
      return 'Bad Request'
    }
    return { data: { merged_by_type: { quark: [{ url: quark, note: '飞驰人生' }] } } }
  })
  const cfg = config([{ ...source('pan', base, 'pansou'), apiKey: 'test-token' }])
  const result = await new Aggregator().search('飞驰人生', cfg)
  expect(calls).toHaveLength(2)
  for (const { headers } of calls) {
    expect(headers['user-agent']).toContain('Mozilla')
    expect(headers.accept).toBe('application/json')
    expect(headers.authorization).toBe('Bearer test-token')
  }
  expect(result.results).toMatchObject([{ url: quark, title: '飞驰人生' }])
})

it('PanSou 超时中断退避，持续 5xx 仅重试一次', async () => {
  const { base, calls } = await mock(({ url }, res) => {
    res.statusCode = url.searchParams.get('kw') === 'slow' ? 403 : 503
    return 'busy'
  })
  const agg = new Aggregator()
  const cfg = config([source('pan', base, 'pansou')])
  const slow = await agg.search('slow', { ...cfg, timeoutMs: 150 })
  expect(slow.sources[0]).toMatchObject({ status: 'timeout', error: '请求超时' })
  expect(calls).toHaveLength(1)
  const failed = await agg.search('busy', cfg)
  expect(failed.sources[0].error).toContain('503')
  expect(calls).toHaveLength(3)
})

it('部分来源失败或没有启用来源时不缓存，恢复后可缓存和强制刷新', async () => {
  let fail = true
  const { base, calls } = await mock(({ url }, res) => {
    if (url.pathname === '/drive' && fail) res.statusCode = 503
    return [{ url: url.pathname === '/drive' ? quark : magnet }]
  })
  const agg = new Aggregator()
  const cfg = config([source('drive', base + '/drive'), source('magnet', base + '/magnet')])
  await agg.search('empty', config([]))
  expect((await agg.search('empty', config([]))).cached).toBe(false)
  expect((await agg.search('q', cfg)).results).toHaveLength(1)
  fail = false
  const recovered = await agg.search('q', cfg)
  expect(recovered.cached).toBe(false)
  expect(recovered.results).toHaveLength(2)
  expect((await agg.search('q', cfg)).cached).toBe(true)
  expect(calls).toHaveLength(4)
  fail = true
  const refreshed = await agg.search('q', cfg, { refresh: true })
  expect(refreshed.cached).toBe(false)
  expect(refreshed.results).toHaveLength(1)
  expect((await agg.search('q', cfg)).cached).toBe(false)
  expect(calls).toHaveLength(8)
})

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
