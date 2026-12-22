import { randomUUID } from 'node:crypto'
import type { AppSettings, TransferRequest } from '../../../shared/types.js'
import { endpoint, json, Problem } from '../../utils/http.js'
import { running, done, failure, type Client } from './client.js'

export class Aria2 implements Client {
  constructor(private config: AppSettings['aria2']) {}
  private async rpc(name: string, ...args: unknown[]) {
    const { url, secret } = this.config
    if (secret) args.unshift('token:' + secret)
    const data = await json(new URL(url).pathname === '/' ? endpoint(url, '/jsonrpc') : url, {
      json: { jsonrpc: '2.0', id: randomUUID(), method: 'aria2.' + name, params: args },
    })
    if (data.error || !data.result) throw new Problem('Aria2 RPC 请求失败，请检查密钥或 GID')
    return data.result
  }
  async test() {
    await this.rpc('getVersion')
  }
  async start(task: TransferRequest) {
    return running(await this.rpc('addUri', [task.url], task.target ? { dir: task.target } : {}))
  }
  async check(id: string) {
    const item = await this.rpc('tellStatus', id, [
      'status',
      'followedBy',
      'completedLength',
      'totalLength',
    ])
    if (item.followedBy?.[0]) return running(item.followedBy[0])
    if (item.status === 'complete') return done()
    if (['error', 'removed'].includes(item.status)) failure('Aria2 下载失败或被移除')
    return running(id, (100 * Number(item.completedLength)) / Number(item.totalLength))
  }
}
