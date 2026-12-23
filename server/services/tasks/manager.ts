import { randomUUID } from 'node:crypto'
import { configured, type TaskRecord, type TransferRequest } from '../../../shared/types.js'
import type { Store } from '../../config/store.js'
import { message, Problem } from '../../utils/http.js'
import { parseLinks } from '../../utils/parser.js'
import { OpenList } from '../integrations/openlist.js'
import { Jellyfin } from '../integrations/jellyfin.js'
import { Aria2 } from '../integrations/aria2.js'
import { QBittorrent } from '../integrations/qbittorrent.js'
import { Quark } from '../integrations/quark.js'
import { Aliyun } from '../integrations/aliyun.js'
import { PikPak } from '../integrations/pikpak.js'
import { RemoteFailure, type Client } from '../integrations/client.js'

const historyLimit = 300
const active = (task: TaskRecord) => task.status === 'running' || task.status === 'queued'
function trimHistory(tasks: TaskRecord[]) {
  if (tasks.length <= historyLimit) return tasks
  const ended = tasks.filter((task) => !active(task))
  if (ended.length <= historyLimit) return tasks
  const recent = new Set(ended.sort((a, b) => b.createdAt - a.createdAt).slice(0, historyLimit))
  return tasks.filter((task) => active(task) || recent.has(task))
}

export function clients(store: Store) {
  const s = store.settings.value
  return {
    openlist: new OpenList(s.openlist),
    jellyfin: new Jellyfin(s.jellyfin),
    aria2: new Aria2(s.aria2),
    qbittorrent: new QBittorrent(s.qbittorrent),
    quark: new Quark(s.quark),
    pikpak: new PikPak(s.pikpak),
    aliyun: new Aliyun(s.aliyun, async (prev, next) => {
      await store.settings.update((current) =>
        current.aliyun.refreshToken === prev
          ? { ...current, aliyun: { ...current.aliyun, refreshToken: next } }
          : current
      )
    }),
  }
}
export class TaskManager {
  services: ReturnType<typeof clients>
  private timer?: NodeJS.Timeout
  private work?: Promise<void>
  private stopped = false
  private misses = new Map<string, number>()
  constructor(
    private store: Store,
    private interval = 6000
  ) {
    this.services = clients(store)
    if (store.tasks.value.length > historyLimit)
      void store.tasks.update(trimHistory).catch(() => console.error('任务历史裁剪失败，请检查数据目录'))
    this.schedule(0)
  }
  reload() {
    this.services = clients(this.store)
  }
  private active() {
    return this.store.tasks.value.filter(active)
  }
  private schedule(delay: number) {
    if (this.stopped || this.work || !this.active().length) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.work = this.tick()
        .catch(() => {
          console.error('任务队列写入失败，请检查数据目录')
        })
        .finally(() => {
          this.work = undefined
          this.schedule(this.active().some((t) => t.status === 'queued') ? 100 : this.interval)
        })
    }, delay)
    this.timer.unref()
  }
  get polling() {
    return !!(this.timer || this.work)
  }
  async close() {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = undefined
    await this.work
  }
  private validate(input: TransferRequest) {
    const resource = parseLinks(input.url)[0]
    if (!resource) throw new Problem('无法识别资源链接')
    const c = input.channel
    if (
      resource.type === 'drive'
        ? c !== resource.platform || !['quark', 'aliyun'].includes(c)
        : ['quark', 'aliyun'].includes(c)
    ) {
      throw new Problem('该通道不支持这种链接')
    }
    if (!configured(this.store.settings.value, c)) throw new Problem('请先配置执行通道')
    const config = this.store.settings.value[c]
    const target = input.target || ('path' in config ? config.path : config.folderId)
    if (c === 'openlist' && !target.startsWith('/')) throw new Problem('OpenList 目录必须为绝对路径')
    if (input.refresh && !input.refreshPath.startsWith('/')) throw new Problem('请填写刷新目录')
    return {
      ...input,
      target,
      url: resource.url,
      code: input.code || resource.code,
      title: input.title || resource.title,
    }
  }
  private async prepare(input: TransferRequest, selected?: string) {
    const task = this.validate(input)
    if (task.channel !== 'openlist') {
      if (selected !== undefined) throw new Problem('此通道不使用 OpenList 离线下载工具')
      return task
    }
    const openlist = this.services.openlist
    if (selected !== undefined) await openlist.validateTool(task.target, selected)
    task.openlistTool = selected ?? task.openlistTool ?? openlist.defaultTool
    return task
  }
  async add(input: TransferRequest) {
    const task: TaskRecord = {
      ...await this.prepare(input, input.openlistTool),
      id: randomUUID(),
      status: 'queued',
      progress: 0,
      createdAt: Date.now(),
      effects: {},
    }
    await this.store.tasks.update((list) => [task, ...trimHistory(list)])
    this.schedule(0)
    return task
  }
  async retry(id: string, openlistTool?: string) {
    const prev = this.store.tasks.value.find((t) => t.id === id)
    if (prev?.status !== 'failed') throw new Problem('只能重试失败任务')
    const normalized = await this.prepare(prev, openlistTool)
    await this.store.tasks.update((list) => {
      const current = list.find((t) => t.id === id)
      if (current?.status !== 'failed' || current !== prev) throw new Problem('只能重试失败任务')
      return list.map((t) =>
        t !== current
          ? t
          : {
              ...t,
              ...normalized,
              status: 'queued',
              createdAt: Date.now(),
              progress: 0,
              remoteId: undefined,
              error: undefined,
              effects: {},
            }
      )
    })
    this.schedule(0)
  }
  async remove(id?: string) {
    await this.store.tasks.update((list) =>
      list.filter((t) => (id ? t.id !== id : t.status !== 'completed'))
    )
    if (id) this.misses.delete(id)
    if (!this.active().length) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }
  private patch(id: string, changes: Partial<TaskRecord>) {
    return this.store.tasks.update((list) => {
      const updated = list.map((t) => (t.id === id ? { ...t, ...changes } : t))
      return changes.status === 'completed' || changes.status === 'failed' ? trimHistory(updated) : updated
    })
  }
  private async tick() {
    for (const task of this.active().reverse()) {
      if (this.stopped) break
      if (!this.store.tasks.value.includes(task)) continue
      const { id, remoteId } = task
      const services = this.services
      const client: Client = services[task.channel]
      if (task.status === 'running' && !remoteId) {
        await this.patch(id, { status: 'failed', error: '提交时服务中断，请核对目标端再重试' })
        continue
      }
      let input = task
      if (!remoteId) {
        const openlistTool = task.channel === 'openlist' ? task.openlistTool ?? services.openlist.defaultTool : undefined
        input = { ...task, openlistTool }
        await this.patch(id, task.channel === 'openlist' ? { status: 'running', openlistTool } : { status: 'running' })
      }
      let progress
      try {
        progress = remoteId ? await client.check!(remoteId, task) : await client.start(input)
        this.misses.delete(id)
      } catch (error) {
        const count = (this.misses.get(id) || 0) + 1
        if (remoteId && !(error instanceof RemoteFailure) && count < 4) {
          this.misses.set(id, count)
          continue
        }
        this.misses.delete(id)
        await this.patch(id, { status: 'failed', error: message(error) })
        continue
      }
      if (!progress.done) {
        if (progress.id !== remoteId || task.progress !== progress.progress) {
          await this.patch(id, { remoteId: progress.id, progress: progress.progress })
        }
        continue
      }
      if (!this.store.tasks.value.some((t) => t.id === id)) continue
      const effects: TaskRecord['effects'] = {}
      if (task.refresh) {
        try {
          await services.openlist.list(task.channel === 'openlist' ? task.target : task.refreshPath, true)
          effects.openlist = 'ok'
        } catch (error) {
          effects.openlist = message(error)
        }
      }
      if (task.scan) {
        try {
          await services.jellyfin.scan()
          effects.jellyfin = 'ok'
        } catch (error) {
          effects.jellyfin = message(error)
        }
      }
      await this.patch(id, { status: 'completed', progress: 100, effects })
    }
  }
}
