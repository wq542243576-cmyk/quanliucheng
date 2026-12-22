import type { AppSettings, TransferRequest } from '../../../shared/types.js'
import { json, Problem } from '../../utils/http.js'
import { running, done, failure, type Client } from './client.js'

export class PikPak implements Client {
  constructor(
    private config: AppSettings['pikpak'],
    private base = 'https://api-drive.mypikpak.com/drive/v1'
  ) {}
  private async call(path: string, body?: unknown) {
    const data = await json(this.base + path, {
      headers: { Authorization: 'Bearer ' + this.config.token },
      json: body,
    })
    if (data.error) throw new Problem('PikPak 授权或请求失败')
    return data
  }
  async test() {
    await this.call('/files?limit=1')
  }
  async start(task: TransferRequest) {
    const data = await this.call('/files', {
      kind: 'drive#file',
      upload_type: 'UPLOAD_TYPE_URL',
      parent_id: task.target,
      url: { url: task.url },
      params: { from: 'file' },
      folder_type: 'DOWNLOAD',
    })
    if (data.file?.phase === 'PHASE_TYPE_COMPLETE') return done()
    return running(data.task?.id || data.task_id)
  }
  async check(id: string) {
    const data = await this.call('/tasks/' + encodeURIComponent(id))
    const task = data.task || data
    if (task.phase === 'PHASE_TYPE_COMPLETE') return done()
    if (['PHASE_TYPE_ERROR', 'PHASE_TYPE_FAILED'].includes(task.phase)) failure('PikPak 离线失败')
    return running(id, task.progress)
  }
}
