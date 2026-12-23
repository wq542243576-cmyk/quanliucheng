import { it, expect } from 'vitest'
import { OpenList } from '../server/services/integrations/openlist.js'
import { preferredOpenListTool } from '../web/OpenListTool.js'
import { Jellyfin } from '../server/services/integrations/jellyfin.js'
import { Quark } from '../server/services/integrations/quark.js'
import { Aliyun } from '../server/services/integrations/aliyun.js'
import { Aria2 } from '../server/services/integrations/aria2.js'
import { QBittorrent } from '../server/services/integrations/qbittorrent.js'
import { PikPak } from '../server/services/integrations/pikpak.js'
import { defaults } from '../server/config/store.js'
import { mock, task, magnet, hash } from './mock.js'

it('OpenList 登录后列目录、创建、发现工具、下载、等待上传、刷新，Jellyfin 扫描', async () => {
  let uploading = true
  const { base, calls } = await mock(({ url }, res) => {
    let data: any = null
    switch (url.pathname) {
      case '/api/auth/login':
        data = { token: 'signed' }
        break
      case '/api/fs/list':
        data = { content: [{ name: 'Movies', size: 0, is_dir: true }] }
        break
      case '/api/fs/mkdir':
        break
      case '/api/public/offline_download_tools':
        data = ['aria2', 'qBittorrent']
        break
      case '/api/fs/add_offline_download':
        data = { tasks: [{ id: 'tid' }] }
        break
      case '/api/task/offline_download/info':
        data = { state: 2, status: 'maybe transferring' }
        break
      case '/api/task/offline_download_transfer/undone':
        data = uploading ? [{ name: 'transfer to (/Movies)' }] : []
        break
      case '/api/task/offline_download_transfer/done':
        data = []
        break
      case '/System/Info':
        return { Version: '10.10' }
      case '/Library/Refresh':
        res.statusCode = 204
        return ''
      default:
        return
    }
    return { code: 200, data }
  })
  const open = new OpenList({ ...defaults().openlist, url: base, username: 'admin', password: 'pass' })
  await open.test()
  expect((await open.list('/'))[0].name).toBe('Movies')
  await open.mkdir('/Movies')
  expect(await open.tools()).toEqual(['aria2', 'qBittorrent'])
  expect((await open.start(task)).id).toBe('tid')
  expect((await open.check('tid', task)).done).toBe(false)
  uploading = false
  expect((await open.check('tid', task)).done).toBe(true)
  await open.list('/Movies', true)
  expect(calls[0].body).toEqual({ username: 'admin', password: 'pass' })
  expect(calls.slice(1).every((c) => c.headers.authorization === 'signed')).toBe(true)
  expect(calls[3].body.path).toBe('/Movies')
  expect(calls[4].method).toBe('GET')
  expect(calls[5].body).toMatchObject({ urls: [magnet], path: '/Movies', tool: 'aria2' })
  expect(calls[6].url.searchParams.get('tid')).toBe('tid')
  expect(calls.at(-1)?.body.refresh).toBe(true)
  const jelly = new Jellyfin({ url: base, apiKey: 'key', scan: true })
  await jelly.test()
  await jelly.scan()
  expect(calls.slice(-2).map((c) => c.method)).toEqual(['GET', 'POST'])
  expect(calls.at(-1)?.headers['x-emby-token']).toBe('key')
})
it('夸克完整授权、分享分页、文件令牌与状态', async () => {
  const { base, calls } = await mock(({ url }) => {
    const page = url.searchParams.get('_page')
    switch (url.pathname) {
      case '/file/sort':
        return { data: { list: [{ fid: 'folder', dir: true, file_name: 'Movies' }] } }
      case '/share/sharepage/token':
        return { code: 0, data: { stoken: 'stoken' } }
      case '/share/sharepage/detail':
        return {
          metadata: { _total: 2 },
          data: { list: [{ fid: 'id' + page, share_fid_token: 't' + page }] },
        }
      case '/share/sharepage/save':
        return { data: { task_id: 'saved' } }
      case '/task':
        return { data: { status: 2 } }
    }
  })
  const client = new Quark({ cookie: 'foo=bar', folderId: '0' }, base)
  await client.test()
  expect(
    (await client.start({ ...task, url: 'https://pan.quark.cn/s/abc', code: '1234', target: 'folder' })).id
  ).toBe('saved')
  expect((await client.check('saved')).done).toBe(true)
  expect(calls.every((c) => c.headers.cookie === 'foo=bar')).toBe(true)
  expect(calls[1].body).toEqual({ pwd_id: 'abc', passcode: '1234' })
  expect(calls[2].url.searchParams.get('stoken')).toBe('stoken')
  expect(calls[4].body).toMatchObject({
    to_pdir_fid: 'folder',
    fid_list: ['id1', 'id2'],
    fid_token_list: ['t1', 't2'],
  })
  expect(calls[5].url.searchParams.get('task_id')).toBe('saved')
})
it('阿里云盘换令牌、分享列表、批量复制，拒绝部分成功', async () => {
  let status = 201
  const { base, calls } = await mock(({ url }) => {
    switch (url.pathname) {
      case '/auth':
        return { access_token: 'access', refresh_token: 'next', default_drive_id: 'drive' }
      case '/v2/share_link/get_share_token':
        return { share_token: 'shared' }
      case '/adrive/v2/file/list_by_share':
        return { items: [{ file_id: 'item' }] }
      case '/adrive/v2/batch':
        return { responses: [{ status }] }
    }
  })
  let rotation = ''
  const ali = new Aliyun(
    { refreshToken: 'old', driveId: '', folderId: 'root' },
    async (a, b) => {
      rotation = a + '-' + b
    },
    base,
    base + '/auth'
  )
  const input = { ...task, url: 'https://www.alipan.com/s/qwerty', code: 'abc1', target: 'movies' }
  await ali.test()
  expect(rotation).toBe('old-next')
  expect((await ali.start(input)).done).toBe(true)
  expect(calls[0].body.refresh_token).toBe('old')
  expect(calls[1].body).toEqual({ share_id: 'qwerty', share_pwd: 'abc1' })
  expect(calls[2].headers.authorization).toBe('Bearer access')
  expect(calls[3].headers['x-share-token']).toBe('shared')
  expect(calls[3].body.requests[0]).toMatchObject({
    url: '/file/copy',
    body: { file_id: 'item', to_drive_id: 'drive', to_parent_file_id: 'movies' },
  })
  status = 403
  await expect(ali.start(input)).rejects.toThrow('复制未全部成功')
})
it('PikPak 提交和状态', async () => {
  const { base, calls } = await mock(({ method, url }) =>
    method === 'POST'
      ? { task: { id: 'pp' } }
      : url.pathname === '/tasks/pp'
        ? { phase: 'PHASE_TYPE_COMPLETE' }
        : { files: [] }
  )
  const pik = new PikPak({ token: 'pik', folderId: '' }, base)
  await pik.test()
  expect((await pik.start(task)).id).toBe('pp')
  expect(calls[1].headers.authorization).toBe('Bearer pik')
  expect(calls[1].body).toMatchObject({
    upload_type: 'UPLOAD_TYPE_URL',
    url: { url: magnet },
    parent_id: task.target,
  })
  expect((await pik.check('pp')).done).toBe(true)
})
it('Aria2 跟随磁力元数据 GID', async () => {
  const { base, calls } = await mock(({ body }) => {
    switch (body.method) {
      case 'aria2.getVersion':
        return { result: { version: '1' } }
      case 'aria2.addUri':
        return { result: 'gid' }
      case 'aria2.tellStatus':
        return {
          result:
            body.params[1] === 'gid'
              ? { status: 'complete', followedBy: ['next'] }
              : { status: 'active', totalLength: '800', completedLength: '200' },
        }
    }
  })
  const aria = new Aria2({ url: base, secret: 'pass', path: '' })
  await aria.test()
  expect((await aria.start(task)).id).toBe('gid')
  expect(calls[1].url.pathname).toBe('/jsonrpc')
  expect(calls[1].body.params).toEqual(['token:pass', [magnet], { dir: '/Movies' }])
  expect((await aria.check('gid')).id).toBe('next')
  expect((await aria.check('next')).progress).toBe(25)
})
it('qBittorrent 会话、表单和 infohash 进度', async () => {
  const { base, calls } = await mock(({ url }, res) => {
    switch (url.pathname) {
      case '/api/v2/auth/login':
        res.setHeader('Set-Cookie', 'SID=abc; Path=/')
        return 'Ok.'
      case '/api/v2/app/version':
        return 'v5.0.1'
      case '/api/v2/torrents/add':
        return 'Ok.'
      case '/api/v2/torrents/info':
        return [{ progress: 1, state: 'uploading' }]
    }
  })
  const qb = new QBittorrent({ url: base, username: 'user', password: 'pwd', path: '' })
  await qb.test()
  expect((await qb.start(task)).id).toBe(hash)
  expect((await qb.check(hash)).done).toBe(true)
  expect(calls[0].body).toBe('username=user&password=pwd')
  expect(calls[2].body).toContain(magnet)
  expect(calls[2].body).toContain('name="savepath"')
  expect(calls[2].headers.cookie).toBe('SID=abc')
  expect(calls[3].url.searchParams.get('hashes')).toBe(hash)
})

it('OpenList 根目录只匹配根目录或同一任务，兼容空上传队列及错误终态', async () => {
  let info: unknown = { state: 2, status: '上传' }
  let undone: unknown = [{ name: 'transfer to (/Movies)' }]
  let done: unknown = [{ name: 'transfer to (/Other)', state: 4 }]
  const { base } = await mock(({ url }) => ({
    code: 200,
    data: url.pathname.endsWith('/info') ? info : url.pathname.endsWith('/undone') ? undone : done,
  }))
  const open = new OpenList({ ...defaults().openlist, url: base, token: 'test' })
  const check = () => open.check('tid', { ...task, target: '/' })
  expect((await check()).done).toBe(true)
  undone = [{ name: 'transfer to (/)' }]
  expect((await check()).progress).toBe(99)
  undone = null
  done = null
  expect((await check()).done).toBe(true)
  undone = {}
  done = 'invalid'
  await expect(check()).rejects.toThrow('查询上传进度失败')
  undone = []
  done = [{ name: 'tid to (/Other)', state: 'errored' }]
  await expect(check()).rejects.toThrow('上传失败')
  info = null
  await expect(check()).rejects.toThrow('未返回下载任务信息')
  for (const state of [5, 6, 'errored', 'error', 'cancelled']) {
    info = { state }
    await expect(check()).rejects.toThrow('下载失败或已取消')
  }
})

it('OpenList 按真实挂载类型优先光鸭，未知目录可以手选，其他目录优先可用默认工具', () => {
  const tools = ['GuangYaPan', 'aria2', 'qBittorrent']
  expect(preferredOpenListTool('GuangYaPan', tools, 'aria2')).toBe('GuangYaPan')
  expect(preferredOpenListTool('GuangYaPan', ['aria2'], 'aria2')).toBe('aria2')
  expect(preferredOpenListTool('Local', tools, 'qBittorrent')).toBe('qBittorrent')
  expect(preferredOpenListTool('Local', tools, 'GuangYaPan')).toBe('')
  expect(preferredOpenListTool(null, tools, 'aria2')).toBe('')
  expect(preferredOpenListTool('Local', tools, 'missing')).toBe('')
})

it('OpenList 区分登录、权限、提交、下载和上传异常，保留安全的短原因', async () => {
  let loginFails = true
  let state = 5
  let submits = 0
  const raw = '远端拒绝，空间不足。 https://admin:pass@nas.test/download?token=abc ' +
    'Authorization: Bearer temporary-token password="hello world" 远端密钥 private-token ' +
    'magnet:?xt=urn:btih:' + 'a'.repeat(40) + '\n  at /private/server.go:39'
  const { base, calls } = await mock(({ url }, res) => {
    switch (url.pathname) {
      case '/api/auth/login':
        return loginFails ? { code: 401, message: '账号被锁定 password=private-pass' }
          : { code: 200, data: { token: 'session-secret' } }
      case '/api/fs/list':
        res.statusCode = 403
        return { message: '目录受保护 token=session-secret' }
      case '/api/fs/add_offline_download':
        submits++
        return { code: 500, message: raw + ' 附加说明'.repeat(100) }
      case '/api/task/offline_download/info':
        return { code: 200, data: { state, status: '上传', error: raw } }
      case '/api/task/offline_download_transfer/undone':
        return { code: 200, data: [] }
      case '/api/task/offline_download_transfer/done':
        return { code: 200, data: [{ name: 'tid to (/Other)', state: 4, error: raw }] }
    }
  })
  const byPassword = new OpenList({ ...defaults().openlist, url: base, username: 'private-user', password: 'private-pass' })
  await expect(byPassword.list('/')).rejects.toThrow('OpenList 登录失败：账号被锁定')
  loginFails = false
  const lookups = await Promise.allSettled([byPassword.list('/'), byPassword.list('/other')])
  expect(lookups[0]).toMatchObject({ reason: { message: expect.stringContaining('读取目录权限不足：目录受保护') } })
  expect(JSON.stringify(lookups)).not.toContain('session-secret')
  expect(calls.filter(({ url }) => url.pathname === '/api/auth/login')).toHaveLength(2)
  const open = new OpenList({ ...defaults().openlist, url: base, token: 'private-token' })
  const verify = async (job: Promise<unknown>, stage: string) => {
    const result = await job.catch((error: Error) => error.message)
    expect(result).toContain(stage + '：远端拒绝，空间不足。')
    for (const secret of ['nas.test', 'temporary-token', 'hello world', 'private-token', 'magnet:?', '/private/server.go'])
      expect(result).not.toContain(secret)
    expect(String(result).length).toBeLessThanOrEqual(250)
  }
  await verify(open.start({ ...task, openlistTool: 'GuangYaPan' }), '提交离线下载失败')
  expect(submits).toBe(1)
  await verify(open.check('tid', task), '下载失败或已取消')
  state = 2
  await verify(open.check('tid', task), '上传失败')
})

it('OpenList 保留与用户名拼写重叠的正常词，隐藏短凭据、已轮换会话及字段值', async () => {
  let logins = 0
  const raw = 'Contact an administrator. 用户ADMIN无权限 admin; x!xx xq7x xr8x xz9x ' +
    'session_id=field-session passcode="quoted \\"value\\" remains" ' +
    'password=%22mixed field" token%3D%22encoded%20value%22 ' +
    'https://nas.test/private%20location?token=link-value Cookie: other-cookie'
  const { base } = await mock(({ url, headers }) => {
    if (url.pathname === '/api/auth/login') return { code: 200, data: { token: ++logins === 1 ? 'r8' : 'z9' } }
    if (headers.authorization === 'r8') return { code: 401 }
    return { code: 403, message: raw }
  })
  const config = { ...defaults().openlist, url: base, username: 'admin', password: '!x' }
  const message = async (client: OpenList) => await client.list('/').then(() => '', (error: Error) => error.message)
  const byToken = await message(new OpenList({ ...config, token: 'q7' }))
  const bySession = await message(new OpenList(config))
  for (const reason of [byToken, bySession]) {
    expect(reason).toContain('Contact an administrator. 用户[已隐藏]无权限 [已隐藏]; x[已隐藏]x')
    expect(reason).not.toMatch(/!x|field-session|quoted|remains|mixed|encoded|nas\.test|location|link-value|other-cookie/)
  }
  expect(byToken).not.toContain('q7')
  expect(bySession).not.toMatch(/r8|z9/)
  expect(logins).toBe(2)
})

it('夸克兼容空目录和异常列表，非法任务状态不再轮询', async () => {
  let status: unknown
  const { base } = await mock(({ url }) => {
    if (url.pathname === '/file/sort') return { data: { list: null } }
    if (url.pathname.endsWith('/token')) return { data: { stoken: 'stoken' } }
    if (url.pathname.endsWith('/detail')) return { data: { list: {} } }
    return { data: { status } }
  })
  const quark = new Quark(defaults().quark, base)
  expect(await quark.folders()).toEqual([])
  await expect(quark.start({ ...task, url: 'https://pan.quark.cn/s/abc' })).rejects.toThrow('分享为空')
  for (status of [undefined, null, '1', '2', 'bad', -1, 1.5, 3])
    await expect(quark.check('id')).rejects.toThrow('任务状态异常')
  for (status of [0, 1]) expect((await quark.check('id')).done).toBe(false)
})

it('阿里云盘保留空尾页之前的文件，401 刷新会话后仅重试未成功的批次', async () => {
  let logins = 0
  const { base, calls } = await mock(({ url, headers, body }, res) => {
    if (url.pathname === '/auth') return { access_token: 'a' + ++logins, default_drive_id: 'drive' }
    if (url.pathname.endsWith('/get_share_token')) return { share_token: 's' + logins }
    if (url.pathname.endsWith('/list_by_share'))
      return body.marker
        ? { items: [], next_marker: 'ignore' }
        : { items: Array.from({ length: 21 }, (_, i) => ({ file_id: String(i) })), next_marker: 'next' }
    if (body.requests[0].id === '20' && headers.authorization === 'Bearer a1') {
      res.statusCode = 401
      return ''
    }
    return { responses: body.requests.map(() => ({ status: 201 })) }
  })
  const ali = new Aliyun(defaults().aliyun, async () => {}, base, base + '/auth')
  await ali.test()
  expect((await ali.start({ ...task, url: 'https://www.alipan.com/s/abc' })).done).toBe(true)
  expect(logins).toBe(2)
  expect(calls.filter((c) => c.url.pathname.endsWith('/list_by_share')).map((c) => c.body.marker))
    .toEqual(['', 'next'])
  const batches = calls.filter((c) => c.url.pathname.endsWith('/batch'))
  expect(batches.map((c) => c.body.requests[0].id)).toEqual(['0', '20', '20'])
  expect(batches[2].headers).toMatchObject({ authorization: 'Bearer a2', 'x-share-token': 's2' })
})

it('阿里云盘令牌失效最多重试一次，失效会话不复用，空首页报错', async () => {
  let logins = 0
  const { base } = await mock(({ url }, res) => {
    if (url.pathname === '/auth') return { access_token: 'a' + ++logins, default_drive_id: 'drive' }
    if (logins <= 2) {
      res.statusCode = logins === 1 ? 400 : 200
      return { code: 'AccessTokenInvalid' }
    }
    if (url.pathname.endsWith('/get_share_token')) return { share_token: 'valid' }
    return { items: [] }
  })
  const ali = new Aliyun(defaults().aliyun, async () => {}, base, base + '/auth')
  const input = { ...task, url: 'https://www.alipan.com/s/abc' }
  await expect(ali.start(input)).rejects.toThrow('授权失效')
  expect(logins).toBe(2)
  await expect(ali.start(input)).rejects.toThrow('未返回可转存文件')
  expect(logins).toBe(3)
})
