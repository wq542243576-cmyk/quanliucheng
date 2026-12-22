import type { AppSettings, TransferRequest } from '../../../shared/types.js'
import { endpoint, request, Problem } from '../../utils/http.js'
import { parseLinks } from '../../utils/parser.js'
import { running, done, failure, type Client } from './client.js'

export class QBittorrent implements Client {
  private cookie = ''
  constructor(private config: AppSettings['qbittorrent']) {}
  private async call(path: string, body?: FormData, retry = true): ReturnType<typeof request> {
    const { url, username, password } = this.config
    const base = endpoint(url, '/api/v2/')
    const Referer = endpoint(url, '/')
    if (!this.cookie && username) {
      const login = await request(base + 'auth/login', {
        headers: { Referer },
        body: new URLSearchParams({ username, password }),
      })
      this.cookie = login.headers.get('set-cookie')?.split(';')[0] || ''
      if (!this.cookie || login.text.trim() === 'Fails.') throw new Problem('qBittorrent 登录失败')
    }
    try {
      return await request(base + path, { headers: { Cookie: this.cookie, Referer }, body })
    } catch (error) {
      if (retry && this.cookie && error instanceof Problem && /40[13]/.test(error.message)) {
        this.cookie = ''
        return this.call(path, body, false)
      }
      throw error
    }
  }
  async test() {
    if (!/^v?\d/.test((await this.call('app/version')).text)) throw new Problem('qBittorrent 版本查询失败')
  }
  async start(task: TransferRequest) {
    const body = new FormData()
    body.set('urls', task.url)
    if (task.target) body.set('savepath', task.target)
    const response = await this.call('torrents/add', body)
    if (response.text.trim() !== 'Ok.' && response.text.trim() !== '') throw new Problem('添加种子失败')
    return running(parseLinks(task.url)[0].infoHash!)
  }
  async check(id: string) {
    const item = (await this.call('torrents/info?hashes=' + encodeURIComponent(id))).json()[0]
    if (!item) throw new Problem('qBittorrent 未找到该任务')
    if (['error', 'missingFiles'].includes(item.state)) failure('qBittorrent 任务异常')
    return item.progress >= 1 ? done() : running(id, 100 * item.progress)
  }
}
