import { it, expect, vi } from 'vitest'
import { once } from 'node:events'
import { readFile, readdir } from 'node:fs/promises'
import { createApp } from '../server/app.js'
import { defaults, openStore } from '../server/config/store.js'
import { TaskManager } from '../server/services/tasks/manager.js'
import { mask, merge, MASK } from '../server/utils/security.js'
import { directory, mock, task } from './mock.js'
import type { TaskRecord } from '../shared/types.js'

it('原子写队列在并发更新、失败恢复和重启后保持一致', async () => {
  const dir = await directory()
  const store = await openStore(dir, '')
  await Promise.all(
    Array.from({ length: 36 }, (_, i) => store.history.update((prev) => [...prev, String(i)]))
  )
  await expect(
    store.history.update(() => {
      throw Error('bad')
    })
  ).rejects.toThrow('bad')
  await store.history.update((prev) => [...prev, 'end'])
  const next = await openStore(dir, '')
  expect(next.history.value).toHaveLength(37)
  expect(next.history.value.at(-1)).toBe('end')
  expect((await readdir(dir)).sort()).toEqual(['history.json', 'settings.json', 'tasks.json'])
})
it('鉴权、脱敏回填、搜索、建任务、失败重试、联动、清理和修改密码', async () => {
  let failed = true
  const { base, calls } = await mock(({ url }) => {
    switch (url.pathname) {
      case '/lookup':
        return [{ title: task.title, url: task.url }]
      case '/api/fs/add_offline_download':
        return { code: 200, data: { tasks: [{ id: 'offline' }] } }
      case '/api/task/offline_download/info':
        return { code: 200, data: { state: failed ? 7 : 2, progress: 100 } }
      case '/api/fs/list':
        return { code: 200, data: { content: [] } }
      case '/Library/Refresh':
        return ''
    }
  })
  const dir = await directory()
  const service = await createApp({ dir, password: 'initial-Password', interval: 20 })
  const server = service.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error()
  const port = addr.port
  let cookie = ''
  let token = ''
  async function call(path: string, method = 'GET', body?: unknown, status = 200) {
    const res = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
      method,
      body: method === 'GET' ? undefined : JSON.stringify(body),
      headers: {
        'content-type': 'application/json',
        cookie,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
    })
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie')!.split(';')[0]
    const data = await res.json()
    expect(res.status, JSON.stringify(data)).toBe(status)
    return data
  }
  try {
    expect((await call('health')).status).toBe('ok')
    await call('settings', 'GET', {}, 401)
    await call('login', 'POST', { password: 'wrong' }, 401)
    const auth = await call('login', 'POST', { password: 'initial-Password' })
    expect(cookie).toContain('panflow=')
    expect((await call('settings')).password).toBe(MASK)
    cookie = ''
    token = auth.token + 'edited'
    await call('settings', 'GET', {}, 401)
    token = auth.token
    const data = await call('settings', 'PUT', {
      openlist: { url: base, token: 'private-token', password: 'private-open' },
      jellyfin: { url: base, apiKey: 'private-jelly' },
      quark: { cookie: 'private-quark' },
      aliyun: { refreshToken: 'private-ali' },
      pikpak: { token: 'private-pik' },
      aria2: { secret: 'private-aria' },
      qbittorrent: { password: 'private-qb' },
      search: {
        proxy: 'http://user:private-proxy@localhost:7890',
        sources: [
          {
            name: 'Custom',
            provider: 'custom',
            enabled: true,
            id: 'custom',
            url: base + '/lookup?key=private-key&q={{query}}',
            apiKey: 'private-api',
            headers: { 'X-Auth': 'private-header' },
          },
        ],
      },
    })
    expect(JSON.stringify(data)).not.toMatch(/private-|initial-Password/)
    expect(data.search.sources[0].url).toBe(base + '/lookup?key=' + MASK + '&q={{query}}')
    expect(JSON.stringify(await call('settings'))).not.toContain('private-')
    data.search.proxy = ''
    data.search.sources[0].url += '&page=1'
    await call('settings', 'PUT', data)
    expect(service.store.settings.value.quark.cookie).toBe('private-quark')
    await call('settings', 'PUT', { openlist: { url: 'file:///tmp' } }, 400)
    for (const search of [null, false, 'bad', [], 123]) await call('settings', 'PUT', { search }, 400)
    await call('parse', 'POST', { text: 'not a link' }, 400)
    expect((await call('parse', 'POST', { text: 'https://pan.baidu.com/s/abc 提取码 3210' })).code).toBe(
      '3210'
    )
    const search = await call('search', 'POST', { query: 'demo' })
    expect(search.results[0].url).toBe(task.url)
    expect((await call('search', 'POST', { query: 'demo' })).cached).toBe(true)
    await call('search', 'POST', { query: 'demo', refresh: 'true' }, 400)
    expect((await call('search', 'POST', { query: 'demo', refresh: true })).cached).toBe(false)
    expect(calls).toHaveLength(2)
    expect(calls[0].headers['x-auth']).toBe('private-header')
    expect(calls[0].url.searchParams.get('key')).toBe('private-key')
    expect(calls[0].url.searchParams.get('page')).toBe('1')
    expect(await call('history')).toEqual(['demo'])
    expect(await call('history', 'DELETE')).toEqual([])
    await call('tasks', 'POST', { ...task, url: 'https://pan.baidu.com/s/abc' }, 400)
    expect(service.manager.polling).toBe(false)
    const created = await call('tasks', 'POST', task, 201)
    const waitStatus = async (status: string) =>
      vi.waitFor(
        async () => {
          expect((await call('tasks'))[0].status).toBe(status)
          expect(service.manager.polling).toBe(false)
        },
        { interval: 15, timeout: 2500 }
      )
    await waitStatus('failed')
    expect(calls.some((c) => c.url.pathname === '/Library/Refresh')).toBe(false)
    failed = false
    await call('tasks/' + created.id + '/retry', 'POST')
    await waitStatus('completed')
    const [done] = await call('tasks')
    expect(done.effects).toEqual({ openlist: 'ok', jellyfin: 'ok' })
    expect(calls.at(-2)?.body).toMatchObject({ path: task.target, refresh: true })
    expect(calls.at(-2)?.headers.authorization).toBe('private-token')
    expect(calls.at(-1)?.headers['x-emby-token']).toBe('private-jelly')
    await call('tasks/completed', 'DELETE')
    expect(await call('tasks')).toEqual([])
    expect(await call('tasks/' + created.id, 'DELETE')).toEqual({ ok: true })
    await call('settings', 'PUT', { password: 'new-password' })
    cookie = ''
    await call('settings', 'GET', {}, 401)
    expect(await readFile(dir + '/settings.json', 'utf8')).not.toContain('new-password')
    await call('login', 'POST', { password: 'new-password' })
    token = ''
    await call('settings')
    expect(await call('logout', 'POST')).toEqual({ ok: true })
    await call('settings', 'GET', {}, 401)
  } finally {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
    await service.close()
  }
})
it('OpenList 目录和工具 API 兼容旧调用，创建及旧任务重试使用经过校验的工具', async () => {
  const target = '/光鸭/电影'
  const entries = [{ name: '子目录', is_dir: true, size: 0 }]
  const { base, calls } = await mock(({ url, body }) => {
    switch (url.pathname) {
      case '/api/fs/list':
        return { code: 200, data: body.path === target
          ? { content: entries, provider: 'GuangYaPan', write: true }
          : body.path === '/只读' ? { content: entries, provider: 'Local', write: false } : { content: entries } }
      case '/api/public/offline_download_tools':
        return { code: 200, data: url.searchParams.get('path') === target
          ? ['aria2', { name: 'GuangYaPan' }, 'SimpleHttp']
          : ['aria2'] }
      case '/api/fs/add_offline_download':
        return { code: 200, data: { tasks: [{ id: 'remote' }] } }
      case '/api/task/offline_download/info':
        return { code: 200, data: { state: 2 } }
    }
  })
  const service = await createApp({ dir: await directory(), password: '', interval: 10 })
  const server = service.app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing server port')
  const port = address.port
  async function call(path: string, method = 'GET', body?: unknown, code = 200) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/' + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    })
    const result = await response.json()
    expect(response.status, JSON.stringify(result)).toBe(code)
    return result
  }
  try {
    await call('settings', 'PUT', { openlist: { url: base, token: 'test-token', path: target } })
    const path = new URLSearchParams({ path: target })
    expect(await call('openlist/list?' + path)).toEqual(entries)
    expect(await call('openlist/list?details=true&' + path)).toEqual({ entries, provider: 'GuangYaPan', write: true })
    expect(await call('openlist/list?details=true&' + new URLSearchParams({ path: '/只读' })))
      .toEqual({ entries, provider: 'Local', write: false })
    expect(await call('openlist/list?details=true')).toEqual({ entries, provider: null, write: null })
    expect(await call('openlist/tools')).toEqual(['aria2'])
    expect(await call('openlist/tools?' + path)).toEqual(['aria2', 'GuangYaPan', 'SimpleHttp'])
    expect(calls.filter((c) => c.url.pathname.endsWith('offline_download_tools')).map((c) => c.url.searchParams.get('path')))
      .toEqual([null, target])
    await call('openlist/tools?path=relative', 'GET', undefined, 400)
    const input = { ...task, target, refresh: false, scan: false }
    for (const tool of ['SimpleHttp', 'Unavailable', 'aria2\n', '']) {
      await call('tasks', 'POST', { ...input, openlistTool: tool }, 400)
    }
    await service.store.tasks.update((old) => [
      { ...input, id: 'old', status: 'failed', createdAt: 1, progress: 0, effects: {} },
      ...old,
    ])
    await call('tasks/old/retry', 'POST', { openlistTool: 'aria2' })
    await vi.waitFor(() => expect(service.store.tasks.value.find((t) => t.id === 'old')).toMatchObject({
      status: 'completed', target, openlistTool: 'aria2',
    }))
    const created = await call('tasks', 'POST', { ...input, openlistTool: 'GuangYaPan' }, 201)
    expect(created.openlistTool).toBe('GuangYaPan')
    await vi.waitFor(() => expect(service.store.tasks.value.find((t) => t.id === created.id)?.status).toBe('completed'))
    expect(calls.filter((c) => c.url.pathname.endsWith('add_offline_download')).map((c) => c.body))
      .toMatchObject([{ path: target, tool: 'aria2' }, { path: target, tool: 'GuangYaPan' }])
  } finally {
    await service.close()
    await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve()))
  }
})

it('OpenList 两次重试同时通过工具校验时，仅一个请求排队并提交一次', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const { base, calls } = await mock(async ({ url }) => {
    if (url.pathname.endsWith('/offline_download_tools')) {
      await held
      return { code: 200, data: ['GuangYaPan'] }
    }
    if (url.pathname.endsWith('/add_offline_download')) return { code: 200, data: { id: 'remote' } }
    if (url.pathname.endsWith('/info')) return { code: 200, data: { state: 2 } }
  })
  const store = await openStore(await directory(), '')
  await store.settings.update((old) => merge(old, { openlist: { url: base, token: 'test' } }))
  await store.tasks.update(() => [{
    ...task, refresh: false, scan: false, id: 'old', status: 'failed', createdAt: 1, progress: 0, effects: {},
  }])
  const manager = new TaskManager(store, 10)
  const attempts = Promise.allSettled([manager.retry('old', 'GuangYaPan'), manager.retry('old', 'GuangYaPan')])
  try {
    await vi.waitFor(() => expect(calls).toHaveLength(2))
    release()
    const settled = await attempts
    expect(settled.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(settled.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { message: '只能重试失败任务' },
    })
    await vi.waitFor(() => expect(store.tasks.value[0]).toMatchObject({
      status: 'completed', openlistTool: 'GuangYaPan',
    }))
    expect(calls.filter(({ url }) => url.pathname.endsWith('/add_offline_download')).map(({ body }) => body))
      .toMatchObject([{ tool: 'GuangYaPan' }])
  } finally {
    release()
    await attempts
    await manager.close()
  }
})

it.each(['deleted', 'completed', 'failed again'] as const)('OpenList 工具校验期间任务变更为 %s 时拒绝旧重试', async (change) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const { base, calls } = await mock(async ({ url }) => {
    if (url.pathname.endsWith('/offline_download_tools')) {
      await held
      return { code: 200, data: ['GuangYaPan'] }
    }
    if (url.pathname.endsWith('/add_offline_download')) return { code: 200, data: { id: 'new-attempt' } }
    if (url.pathname.endsWith('/info')) return { code: 200, data: { state: 7 } }
  })
  const store = await openStore(await directory(), '')
  await store.settings.update((old) => merge(old, { openlist: { url: base, token: 'test' } }))
  const original: TaskRecord = {
    ...task, id: 'old', status: 'failed', createdAt: 1, progress: 0, effects: {},
  }
  await store.tasks.update(() => [original])
  const manager = new TaskManager(store, 10)
  const stale = Promise.allSettled([manager.retry(original.id, 'GuangYaPan')])
  try {
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    if (change === 'deleted') {
      await manager.remove(original.id)
    } else if (change === 'completed') {
      await store.tasks.update(() => [{ ...original, status: 'completed' }])
    } else {
      await manager.retry(original.id)
      await vi.waitFor(() => expect(store.tasks.value[0]).toMatchObject({ status: 'failed', remoteId: 'new-attempt' }))
    }
    const current = store.tasks.value
    release()
    expect(await stale).toMatchObject([{ status: 'rejected', reason: { message: '只能重试失败任务' } }])
    expect(store.tasks.value).toBe(current)
    expect(calls.filter(({ url }) => url.pathname.endsWith('/add_offline_download')))
      .toHaveLength(change === 'failed again' ? 1 : 0)
  } finally {
    release()
    await stale
    await manager.close()
  }
})

it('重启只跟踪已有远端任务，刷新失败时仍记录扫描结果，空闲后停止', async () => {
  const { base, calls } = await mock(({ url }) => {
    if (url.pathname === '/api/task/offline_download/info') return { code: 200, data: { state: 2 } }
    if (url.pathname === '/Library/Refresh') return ''
    return { code: 403 }
  })
  const dir = await directory()
  const store = await openStore(dir, '')
  await store.settings.update((old) =>
    merge(old, { openlist: { url: base, token: 'token' }, jellyfin: { url: base, apiKey: 'key' } })
  )
  const record: TaskRecord = {
    ...task,
    status: 'running',
    id: 'task',
    remoteId: 'remote',
    createdAt: Date.now(),
    progress: 45,
    effects: {},
  }
  await store.tasks.update(() => [record])
  const next = await openStore(dir, '')
  const manager = new TaskManager(next, 10)
  try {
    await vi.waitFor(() => expect(manager.polling).toBe(false))
    expect(next.tasks.value[0].effects.openlist).toContain('OpenList')
    expect(next.tasks.value[0].effects.jellyfin).toBe('ok')
    expect(calls.some((c) => c.url.pathname.includes('add_offline_download'))).toBe(false)
    await manager.remove('task')
    expect(next.tasks.value).toEqual([])
    const cleared = merge(next.settings.value, { openlist: { token: '' } })
    expect(mask(cleared).openlist.token).toBe('')
  } finally {
    await manager.close()
  }
})

it('启动和任务结束时保留所有活跃任务与最新 300 条历史，重试重新归一化参数', async () => {
  const dir = await directory()
  const store = await openStore(dir, '')
  await store.settings.update((old) => merge(old, {
    openlist: { url: 'http://localhost', token: 'token', path: '/New' },
  }))
  const record = (i: number, status: TaskRecord['status']): TaskRecord => ({
    ...task, id: String(i), createdAt: i, status, progress: 0, effects: {}, refresh: false, scan: false,
  })
  const history = Array.from({ length: 302 }, (_, i) => record(i, i % 2 ? 'failed' : 'completed'))
  await store.tasks.update(() => [
    ...history,
    { ...record(302, 'failed'), url: '备注 ' + task.url, title: '', target: '' },
    record(303, 'queued'),
    { ...record(304, 'running'), remoteId: 'remote' },
  ])
  const manager = new TaskManager(store)
  await manager.close()
  await store.flush()
  expect(store.tasks.value).toHaveLength(302)
  expect(store.tasks.value[0].id).toBe('3')
  expect(store.tasks.value.slice(-2).map((t) => t.status)).toEqual(['queued', 'running'])
  await manager.retry('302')
  expect(store.tasks.value.find((t) => t.id === '302')).toMatchObject({
    target: '/New', title: '备注', url: task.url, status: 'queued',
  })
  const resumed = new TaskManager(store)
  vi.spyOn(resumed.services.openlist, 'start').mockResolvedValue({ done: true, progress: 100 })
  vi.spyOn(resumed.services.openlist, 'check').mockResolvedValue({ done: true, progress: 100 })
  try {
    await vi.waitFor(() => expect(resumed.polling).toBe(false))
    const saved = (await openStore(dir, '')).tasks.value
    expect(saved).toHaveLength(300)
    expect(saved[0].id).toBe('5')
    expect(saved.slice(-3).map((t) => t.status)).toEqual(['completed', 'completed', 'completed'])
  } finally {
    await resumed.close()
  }
})

it('搜索模板保留普通参数、片段和编码，按来源和同名参数次序还原掩码', () => {
  const template = 'https://example.com/search?q={{query}}&keyword=any%20text#page'
  const source = { id: 'demo', provider: 'custom', name: 'demo', enabled: true }
  const settings = (url: string) => merge(defaults(), { search: { sources: [{ ...source, url }] } })
  expect(mask(settings(template)).search.sources[0].url).toBe(template)
  const fields = ['apikey', 'API_key', 'key', 'token', 'secret', 'pass', 'password', 'pwd', 'auth',
    'access_token', '%74oken']
  const params = fields.map((key, i) => key + '=secret%2B' + i).join('&')
  const url = 'https://alice:p%40ss@example.com/search?q={{query}}&' + params + '#page'
  const old = settings(url)
  const draft = mask(old)
  const item = draft.search.sources[0]
  expect(item.url).toBe('https://' + MASK + '@example.com/search?q={{query}}&' +
    fields.map((key) => key + '=' + MASK).join('&') + '#page')
  expect(merge(old, draft).search.sources[0].url).toBe(url)
  item.url = item.url.replace('search?q=', 'find?kw=').replace('token=' + MASK, 'token=changed')
  expect(merge(old, draft).search.sources[0].url)
    .toBe(url.replace('search?q=', 'find?kw=').replace('token=secret%2B3', 'token=changed'))
  item.url = item.url.replace('example.com', 'other.example')
  expect(() => merge(old, draft)).toThrow('重新填写凭据')
  expect(() => merge(old, { openlist: { url: 'https://alice:password@example.com' } })).toThrow('凭据')
  expect(() => merge(old, { quark: new Date() })).toThrow('无效的配置项')
})
