import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  defaultSearchTimeoutMs,
  recommendedSources,
  type AppSettings,
  type TaskRecord,
} from '../../shared/types.js'
import { hash, validate } from '../utils/security.js'

export function defaults(): AppSettings {
  return {
    password: '',
    openlist: {
      url: '',
      username: '',
      password: '',
      token: '',
      path: '/',
      tool: 'aria2',
      favorites: [],
      refresh: true,
    },
    jellyfin: { url: '', apiKey: '', scan: false },
    quark: { cookie: '', folderId: '0' },
    aliyun: { refreshToken: '', folderId: 'root', driveId: '' },
    pikpak: { token: '', folderId: '' },
    aria2: { url: '', secret: '', path: '' },
    qbittorrent: { url: '', username: '', password: '', path: '' },
    search: {
      proxy: '',
      cacheSeconds: 300,
      timeoutMs: defaultSearchTimeoutMs,
      sources: [
        {
          id: 'pansou',
          name: 'PanSou',
          provider: 'pansou',
          enabled: true,
          url: process.env.PANSOU_URL?.trim() || 'https://so.252035.xyz/api/search',
        },
        ...recommendedSources(),
        { id: 'apibay', name: 'APIBay', provider: 'apibay', enabled: true, url: 'https://apibay.org' },
        { id: 'nyaa', name: 'Nyaa', provider: 'nyaa', enabled: false, url: 'https://nyaa.si' },
        { id: 'yts', name: 'YTS', provider: 'yts', enabled: false, url: 'https://yts.mx' },
        { id: 'torznab', name: 'Torznab', provider: 'torznab', enabled: false, url: '', apiKey: '' },
      ],
    },
  }
}
class AtomicFile<T> {
  private tail: Promise<void> = Promise.resolve()
  constructor(
    private filename: string,
    private current: T
  ) {}
  get value() {
    return this.current
  }
  update(change: (value: T) => T) {
    const pending = this.tail.then(async () => {
      const next = change(this.current)
      if (next === this.current) return next
      const temp = this.filename + '.tmp'
      await writeFile(temp, JSON.stringify(next), { mode: 0o600 })
      await rename(temp, this.filename)
      this.current = next
      return next
    })
    this.tail = pending.then(
      () => {},
      () => {}
    )
    return pending
  }
  flush() {
    return this.tail
  }
}
export async function openStore(
  dir = process.env.DATA_DIR || './data',
  password = process.env.PANEL_PASSWORD
) {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  async function load<T>(name: string, initial: () => T) {
    const filename = join(dir, name + '.json')
    try {
      return new AtomicFile<T>(filename, JSON.parse(await readFile(filename, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const value = initial()
      const file = new AtomicFile<T>(filename, value)
      await file.update(() => structuredClone(value))
      return file
    }
  }
  const settings = await load('settings', () => ({
    ...defaults(),
    password: password ? hash(password) : '',
  }))
  validate(settings.value)
  const tasks = await load<TaskRecord[]>('tasks', () => [])
  const history = await load<string[]>('history', () => [])
  if (!Array.isArray(tasks.value) || !Array.isArray(history.value)) throw new Error('数据文件格式错误')
  return {
    settings,
    tasks,
    history,
    flush: () => Promise.all([settings.flush(), tasks.flush(), history.flush()]),
  }
}
export type Store = Awaited<ReturnType<typeof openStore>>
