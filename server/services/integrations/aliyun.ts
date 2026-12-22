import type { AppSettings, TransferRequest } from '../../../shared/types.js'
import { request, Problem } from '../../utils/http.js'
import { parseLinks } from '../../utils/parser.js'
import { done, type Client } from './client.js'

class TokenExpired extends Problem {
  constructor() {
    super('阿里云盘授权失效', 502)
  }
}
function invalidToken(code: unknown) {
  const key = String(code).replace(/[._-]/g, '').replace(/(?:access|refresh|share)(?=token)/i, '')
  return /^(?:401|token(?:expired|invalid|revoked)|(?:expired|invalid)token)$/i.test(key)
}
async function post(url: string, body: unknown, headers?: Record<string, string>) {
  const res = await request(url, { json: body, headers, acceptStatuses: [400, 401, 403] })
  if (res.status === 401) throw new TokenExpired()
  const data = res.json()
  if (invalidToken(data?.code) || invalidToken(data?.error)) throw new TokenExpired()
  if (res.status >= 400) throw new Problem('上游 HTTP ' + res.status, 502)
  return data
}

export class Aliyun implements Client {
  private session?: Promise<{ Authorization: string; drive: string }>
  private expiry = 0
  constructor(
    private config: AppSettings['aliyun'],
    private rotate: (prev: string, next: string) => Promise<void>,
    private base = 'https://api.aliyundrive.com',
    private auth = 'https://auth.aliyundrive.com/v2/account/token'
  ) {}
  private async login() {
    const refresh_token = this.config.refreshToken
    const auth = await post(this.auth, { grant_type: 'refresh_token', refresh_token })
    if (!auth.access_token) throw new Problem('阿里云盘授权失败')
    if (auth.refresh_token && auth.refresh_token !== refresh_token) {
      await this.rotate(refresh_token, auth.refresh_token)
      this.config = { ...this.config, refreshToken: auth.refresh_token }
    }
    this.expiry = Date.now() + Math.max(0, (auth.expires_in || 3600) - 120) * 1000
    return {
      Authorization: 'Bearer ' + auth.access_token,
      drive: this.config.driveId || auth.default_drive_id || auth.resource_drive_id,
    }
  }
  private sessionInfo() {
    if (!this.session || Date.now() >= this.expiry) {
      this.expiry = Infinity
      this.session = this.login().catch((error) => {
        this.expiry = 0
        throw error
      })
    }
    return this.session
  }
  async test() {
    await this.sessionInfo()
  }
  async start(task: TransferRequest) {
    const share_id = parseLinks(task.url)[0].shareId!
    let files: string[] | undefined
    let offset = 0
    for (let attempt = 0; ; attempt++) {
      const session = this.sessionInfo()
      try {
        const { Authorization, drive } = await session
        if (!drive) throw new Problem('请设置阿里云盘 Drive ID')
        const headers = { Authorization, Referer: 'https://www.alipan.com/' }
        const token = await post(
          this.base + '/v2/share_link/get_share_token',
          { share_id, share_pwd: task.code || '' },
          headers
        )
        if (!token.share_token) throw new Problem('阿里云盘分享或提取码无效')
        const shared = { ...headers, 'x-share-token': token.share_token }
        // Keep the original file order and never replay successful batches after a refresh.
        files ??= await this.list(share_id, shared)
        for (; offset < files.length; offset += 20) {
          const requests = files.slice(offset, offset + 20).map((file_id) => ({
            id: file_id,
            method: 'POST',
            url: '/file/copy',
            headers: { 'Content-Type': 'application/json' },
            body: {
              file_id,
              share_id,
              to_drive_id: drive,
              to_parent_file_id: task.target || 'root',
              auto_rename: true,
            },
          }))
          const batch = { resource: 'file', requests }
          const { responses } = await post(this.base + '/adrive/v2/batch', batch, shared)
          if (
            Array.isArray(responses) &&
            responses.length === requests.length &&
            responses.every((r) => r.status === 401 || invalidToken(r.body?.code))
          ) throw new TokenExpired()
          if (
            !Array.isArray(responses) ||
            responses.length !== requests.length ||
            responses.some((r) => !(r.status >= 200 && r.status < 300) || r.body?.code)
          ) {
            throw new Problem('阿里云盘复制未全部成功，请核对已转存文件和权限')
          }
        }
        return done()
      } catch (error) {
        if (!(error instanceof TokenExpired)) throw error
        if (this.session === session) {
          this.session = undefined
          this.expiry = 0
        }
        if (attempt) throw error
      }
    }
  }
  private async list(share_id: string, headers: Record<string, string>) {
    const files: string[] = []
    let marker = ''
    do {
      const list = await post(
        this.base + '/adrive/v2/file/list_by_share',
        { share_id, parent_file_id: 'root', limit: 100, marker },
        headers
      )
      if (!Array.isArray(list.items) || !list.items.length) break
      for (const file of list.items) files.push(file.file_id)
      marker = list.next_marker
      if (files.length > 1000) throw new Problem('分享根目录文件过多')
    } while (marker)
    if (!files.length) throw new Problem('阿里云盘未返回可转存文件')
    return files
  }
}
