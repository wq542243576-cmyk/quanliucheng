import type { AppSettings, OpenListEntry, TransferRequest } from '../../../shared/types.js'
import { endpoint, json, Problem } from '../../utils/http.js'
import { done, running, failure, type Client } from './client.js'

const failed = (state: unknown) =>
  ['4', '5', '6', '7', 'failed', 'canceled', 'cancelled', 'errored', 'error'].includes(
    String(state).toLowerCase()
  )

export class OpenList implements Client {
  private session?: string
  constructor(private config: AppSettings['openlist']) {}
  private async call(path: string, body?: unknown, retry = true): Promise<any> {
    const c = this.config
    if (!c.token && !this.session) {
      const result = await json(endpoint(c.url, '/api/auth/login'), {
        json: { username: c.username, password: c.password },
      })
      if (!result.data?.token) throw new Problem('OpenList 登录失败')
      this.session = result.data.token
    }
    const response = await json(endpoint(c.url, '/api/' + path), {
      headers: { Authorization: c.token || this.session! },
      json: body,
    })
    if (response.code === 401 && !c.token && retry) {
      this.session = undefined
      return this.call(path, body, false)
    }
    if (response.code !== 200) throw new Problem('OpenList 操作失败，请检查权限、路径和工具配置', 502)
    return response.data
  }
  async test() {
    await this.list(this.config.path)
  }
  async list(path: string, refresh = false): Promise<OpenListEntry[]> {
    const data = await this.call('fs/list', { path, password: '', page: 1, per_page: 0, refresh })
    return (data?.content || []).map(({ name, is_dir, size }: OpenListEntry) => ({ name, is_dir, size }))
  }
  async mkdir(path: string) {
    await this.call('fs/mkdir', { path })
  }
  async tools(): Promise<string[]> {
    const data = await this.call('public/offline_download_tools')
    return (data?.tools || data || [])
      .map((tool: any) => (typeof tool === 'string' ? tool : tool.name))
      .filter(Boolean)
  }
  async start(task: TransferRequest) {
    const data = await this.call('fs/add_offline_download', {
      path: task.target,
      urls: [task.url],
      tool: this.config.tool,
      delete_policy: 'delete_on_upload_succeed',
    })
    return running(data?.tasks?.[0]?.id || data?.id || data?.task_id)
  }
  async check(id: string, task: TransferRequest) {
    const info = await this.call('task/offline_download/info?tid=' + encodeURIComponent(id), {})
    if (!info) throw new Problem('OpenList 未返回下载任务信息', 502)
    if (failed(info.state)) failure('OpenList 下载失败或已取消')
    if (!['2', 'succeeded'].includes(String(info.state).toLowerCase())) return running(id, info.progress)
    // A completed download may still be uploading into the mounted storage.
    if (/transferr?ing|转存|上传/i.test(info.status)) {
      const base = 'task/offline_download_transfer/'
      const transfers = async (path: string) => {
        const res = await this.call(base + path)
        return Array.isArray(res) ? res : []
      }
      const target = task.target.replace(/\/+$/, '') || '/'
      const related = (t: any) => {
        if (!t?.name) return false
        if (t.start_time && info.start_time && Date.parse(t.start_time) < Date.parse(info.start_time))
          return false
        const name = String(t.name)
        const dest = name
          .split(' to ')
          .at(-1)!
          .replace(/\]\(\//g, '/')
          .replace(/[\[\]()]/g, '')
          .replace(/\/{2,}/g, '/')
        return name.includes(id) || dest === target || (target !== '/' && dest.startsWith(target + '/'))
      }
      if ((await transfers('undone')).some(related)) return running(id, 99)
      if ((await transfers('done')).some((t) => related(t) && failed(t.state)))
        failure('OpenList 上传失败')
    }
    return done()
  }
}
