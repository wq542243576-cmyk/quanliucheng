import { describe, expect, it } from 'vitest'
import { parseLinks, normalizeHash, sizeBytes } from '../server/utils/parser.js'
import { hash, magnet } from './mock.js'

describe('资源解析', () => {
  it.each([
    ['pan.quark.cn/s/Ab-1', 'quark'],
    ['www.alipan.com/s/Ab-1', 'aliyun'],
    ['www.aliyundrive.com/s/Ab-1', 'aliyun'],
    ['pan.baidu.com/s/Ab-1', 'baidu'],
    ['drive.uc.cn/s/Ab-1', 'uc'],
    ['115.com/s/Ab-1', '115'],
    ['mypikpak.com/s/Ab-1', 'pikpak'],
    ['pan.xunlei.com/s/Ab-1', 'thunder'],
    ['cloud.189.cn/t/Ab-1', 'tianyi'],
    ['www.123pan.com/s/Ab-1', '123'],
    ['cloud.189.cn/web/share?code=Ab-1', 'tianyi'],
  ])('%s', (url, platform) => {
    expect(parseLinks('https://' + url + ' 密码：aB23')[0]).toMatchObject({
      platform,
      shareId: 'Ab-1',
      code: 'aB23',
    })
  })
  it('提取码按链接关联，优先读取 URL', () => {
    const rows = parseLinks(
      'https://pan.baidu.com/s/123?pwd=abcd 提取码: 1111\nhttps://pan.quark.cn/s/xyz 提取码：xy12'
    )
    expect(rows.map((x) => x.code)).toEqual(['abcd', 'xy12'])
    expect(parseLinks('https://115.com/s/123#password=tt66')[0].code).toBe('tt66')
    const a = 'https://pan.baidu.com/s/abc'
    const b = 'https://pan.quark.cn/s/xyz'
    expect(parseLinks('密码 aa11 ' + a + '\n提取码 bb22 ' + b).map((r) => r.code)).toEqual(['aa11', 'bb22'])
    expect(parseLinks(a + ' 密码 aa11 ' + b).map((r) => r.code)).toEqual(['aa11', undefined])
  })
  it('磁力去重键、清晰度、编码和体积', () => {
    const title = '4K 1080P HDR 杜比 H.265 中字 1.5GiB'
    const result = parseLinks(
      magnet.toUpperCase().replace('?XT', '?xt') + '&dn=' + encodeURIComponent(title)
    )[0]
    expect(result).toMatchObject({
      infoHash: hash,
      tags: ['4K', '1080P', 'HDR', '杜比', 'HEVC', '中字'],
      size: 1.5 * 2 ** 30,
    })
    expect(normalizeHash('A'.repeat(32))).toBe('0'.repeat(40))
    expect(sizeBytes('4K HDR')).toBeUndefined()
    expect(parseLinks('https://pan.quark.cn/s/123 4K 12.5GB')[0]).toMatchObject({
      size: 12.5 * 2 ** 30,
      tags: ['4K'],
    })
    expect(sizeBytes('400 MiB')).toBe(400 * 2 ** 20)
    expect(parseLinks(magnet + '&tr=udp://example.com')[0].key).toBe(result.key)
  })
  it('忽略无效哈希、冒充域名和无关链接', () => {
    expect(parseLinks('magnet:?xt=urn:btih:123 https://pan.quark.cn.evil.test/s/abc https://foo')).toEqual(
      []
    )
  })
})

it('标题逐项去空白回退，体积要求字节单位', () => {
  expect(parseLinks(magnet + '&dn=%20Title%20', { title: '   ' })[0].title).toBe('Title')
  expect(parseLinks('前缀 ' + magnet + '&dn=+++', { title: '\t' })[0].title).toBe('前缀')
  expect(parseLinks(magnet + '&dn=%20')[0].title).toBe('磁力资源')
  for (const title of ['网络 5G', '比赛 100m', '电影 2024T', '4K']) {
    expect(parseLinks(magnet, { title })[0].size).toBeUndefined()
  }
  expect(sizeBytes('文件 500B')).toBe(500)
  expect(sizeBytes('1.25 TB')).toBe(1.25 * 2 ** 40)
})

it('百度 surl 非空且不重复添加前导 1', () => {
  const url = 'https://pan.baidu.com/share/init?surl='
  expect(parseLinks(url)).toEqual([])
  expect(parseLinks(url + 'abc')[0].shareId).toBe('1abc')
  expect(parseLinks(url + '1abc')[0].shareId).toBe('1abc')
})

it('单分享提取码可位于链接前后，忽略封面和无效磁力链接', () => {
  const cover = 'https://example.com/cover.jpg?pwd=wrong'
  const url = 'https://pan.baidu.com/s/abc'
  expect(parseLinks(cover + '\n提取码: ABC1\nmagnet:?xt=invalid\n' + url)[0].code).toBe('ABC1')
  expect(parseLinks(url + ' ' + cover + ' 提取码: def2')[0].code).toBe('def2')
  expect(parseLinks('密码: aB12 ' + url, { title: 'Title' })[0].code).toBe('aB12')
  expect(parseLinks('密码: ABC1\n' + magnet + '\n' + url)[1].code).toBeUndefined()
  expect(parseLinks(cover + ' ' + url)[0].code).toBeUndefined()
})
