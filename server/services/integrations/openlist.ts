import {
  isOpenListMagnetTool,
  isOpenListToolName,
  type AppSettings,
  type OpenListDirectory,
  type OpenListEntry,
  type TransferRequest,
} from '../../../shared/types.js'
import { endpoint, message, Problem, request } from '../../utils/http.js'
import { done, running, failure, type Client } from './client.js'

const failed = (state: unknown) =>
  ['4', '5', '6', '7', 'failed', 'canceled', 'cancelled', 'errored', 'error'].includes(
    String(state).toLowerCase()
  )
const errorStatuses = Array.from({ length: 200 }, (_, i) => i + 400)
const hidden = '[已隐藏]'
const credentialField = /(?:\b(?:authorization|(?:access|refresh|auth|session)[_ -]?token|session(?:[_ -]?id)?|client[_ -]?secret|api[_ -]?key|token|secret|password|passwd|passcode|pwd|pass|user[_ -]?name)|凭据|令牌|会话|密码|口令|提取码)["']?\s*[:=：]\s*(?:(?:bearer|basic)\s+)?/
const quotedValue = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/
const quotedCredential = new RegExp(credentialField.source + '(?:' + quotedValue.source + ')', 'gi')
const credential = new RegExp(credentialField.source + '(?:' + quotedValue.source + /|\[已隐藏\]|[^\s,;，；}\]]+/.source + ')', 'gi')
const sensitiveLink = /(?:[a-z][a-z\d+.-]*:\/\/|magnet:\?|www\.|(?:[a-z\d-]+\.)+[a-z]{2,}[/:?]|(?:\d{1,3}\.){3}\d{1,3}[/:?])[^\s<>"'，；]*/gi

function decodeReason(value: string) {
  return value.replace(/(?:%[\da-f]{2})+/gi, (part) => {
    try { return decodeURIComponent(part) } catch { return hidden }
  })
}

function safeReason(value: unknown, username: string, secrets: (string | undefined)[]) {
  if (typeof value !== 'string') return ''
  // Strip literal quotes and links before decoding escaped delimiters inside their values.
  const raw = value.slice(0, 2048).replace(/\\\//g, '/')
    .replace(quotedCredential, hidden)
    .replace(sensitiveLink, hidden)
  let reason = decodeReason(raw)
    .trim()
    .split(/[\r\n\u2028\u2029]|\\[rn]|\b(?:stack trace|traceback|goroutine \d+)\b/i, 1)[0]
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\b(?:set-cookie|cookie)["']?\s*[:=：]\s*.*/i, 'Cookie ' + hidden)
    .replace(credential, hidden)
    .replace(/\b(?:bearer|basic)\s+[a-z\d._~+\/=-]+/gi, hidden)
    .replace(sensitiveLink, hidden)
    .replace(/\S+\.(?:go|m?js|ts|py):\d+(?::\d+)?/gi, hidden)
    .replace(/\b[a-z\d_-]{28,}(?:\.[a-z\d_-]+)*/gi, hidden)
  const literals = new Set(secrets.filter((s): s is string => !!s).flatMap((s) => [s, decodeReason(s)]))
  for (const secret of [...literals].sort((a, b) => b.length - a.length)) {
    reason = reason.replaceAll(secret, hidden)
  }
  if (/^[a-z\d_]+$/i.test(username)) {
    // Latin word boundaries keep administrator readable and still catch 用户admin无权限.
    reason = reason.replace(new RegExp('(?<![\\p{Script=Latin}\\p{M}\\d_])' + username + '(?![\\p{Script=Latin}\\p{M}\\d_])', 'giu'), hidden)
  } else if (username) {
    reason = reason.replaceAll(decodeReason(username), hidden)
  }
  return reason.replace(/\s+/g, ' ').trim().slice(0, 220)
}

type Stage = '登录' | '读取目录' | '创建目录' | '查询离线下载工具' | '提交离线下载' | '查询下载进度' | '查询上传进度'

export class OpenList implements Client {
  private session?: string
  private loginJob?: Promise<string>
  constructor(private config: AppSettings['openlist']) {}
  get defaultTool() {
    return this.config.tool
  }
  private reason(value: unknown, ...tokens: (string | undefined)[]) {
    const { username, password, token } = this.config
    return safeReason(value, username, [password, token, this.session, ...tokens])
  }
  private problem(stage: Stage, code: number, raw?: unknown, ...tokens: (string | undefined)[]) {
    const reason = this.reason(raw, ...tokens)
    const summary = code === 401 && stage !== '登录'
      ? '身份验证失败'
      : code === 403 && stage !== '登录'
        ? stage + '权限不足'
        : stage + '失败'
    return new Problem('OpenList ' + summary + (reason ? '：' + reason : code ? '（代码 ' + code + '）' : ''), 502)
  }
  private async exchange(stage: Stage, path: string, body?: unknown, token?: string) {
    let response
    try {
      response = await request(endpoint(this.config.url, '/api/' + path), {
        headers: token ? { Authorization: token } : undefined,
        json: body,
        acceptStatuses: errorStatuses,
      })
    } catch (error) {
      throw this.problem(stage, 0, message(error), token)
    }
    let result
    try {
      result = response.json()
    } catch (error) {
      if (response.status < 400) throw this.problem(stage, 0, message(error), token)
    }
    return {
      code: response.status >= 400 ? response.status : Number(result?.code) || 0,
      reason: result?.message ?? result?.msg,
      data: result?.data,
    }
  }
  private async login() {
    const c = this.config
    if (this.session) return this.session
    if (!this.loginJob) {
      this.loginJob = this.exchange('登录', 'auth/login', { username: c.username, password: c.password })
        .then(({ code, data, reason }) => {
          if (code !== 200 || typeof data?.token !== 'string' || !data.token)
            throw this.problem('登录', code, reason)
          return (this.session = data.token)
        })
        .finally(() => { this.loginJob = undefined })
    }
    return this.loginJob
  }
  private async call(stage: Stage, path: string, body?: unknown) {
    const configuredToken = this.config.token
    const token = configuredToken || await this.login()
    let usedToken = token
    let response = await this.exchange(stage, path, body, usedToken)
    if (response.code === 401 && !configuredToken) {
      if (this.session === token) this.session = undefined
      usedToken = await this.login()
      response = await this.exchange(stage, path, body, usedToken)
    }
    if (response.code !== 200) throw this.problem(stage, response.code, response.reason, token, usedToken)
    return response.data
  }
  async test() {
    await this.list(this.config.path)
  }
  async list(path: string, refresh = false): Promise<OpenListEntry[]> {
    return (await this.listDetails(path, refresh)).entries
  }
  async listDetails(path: string, refresh = false): Promise<OpenListDirectory> {
    const data = await this.call('读取目录', 'fs/list', { path, password: '', page: 1, per_page: 0, refresh })
    if (!data || (data.content != null && !Array.isArray(data.content)))
      throw this.problem('读取目录', 0, '目录响应格式无效')
    return {
      entries: (data.content || []).map(({ name, is_dir, size }: OpenListEntry) => ({ name, is_dir, size })),
      provider: typeof data.provider === 'string' && data.provider && data.provider.toLowerCase() !== 'unknown'
        ? data.provider : null,
      write: typeof data.write === 'boolean' ? data.write : null,
    }
  }
  async mkdir(path: string) {
    await this.call('创建目录', 'fs/mkdir', { path })
  }
  async tools(path?: string): Promise<string[]> {
    const suffix = path === undefined ? '' : '?' + new URLSearchParams({ path })
    const data = await this.call('查询离线下载工具', 'public/offline_download_tools' + suffix)
    const tools = data?.tools ?? data ?? []
    if (!Array.isArray(tools)) throw this.problem('查询离线下载工具', 0, '工具响应格式无效')
    return [...new Set(tools.map((tool: any) => typeof tool === 'string' ? tool : tool?.name).filter(isOpenListToolName))]
  }
  async validateTool(path: string, tool: string) {
    if (!isOpenListMagnetTool(tool)) throw new Problem('OpenList 工具无效或不支持磁力链接')
    if (!(await this.tools(path)).includes(tool)) throw new Problem('OpenList 目标目录的离线下载工具不可用')
  }
  async start(task: TransferRequest) {
    const data = await this.call('提交离线下载', 'fs/add_offline_download', {
      path: task.target,
      urls: [task.url],
      tool: task.openlistTool ?? this.config.tool,
      delete_policy: 'delete_on_upload_succeed',
    })
    const id = data?.tasks?.[0]?.id || data?.id || data?.task_id
    if (!id) throw this.problem('提交离线下载', 0, '服务未返回可追踪的任务 ID，请在目标端确认结果')
    return running(id)
  }
  async check(id: string, task: TransferRequest) {
    const info = await this.call('查询下载进度', 'task/offline_download/info?tid=' + encodeURIComponent(id), {})
    if (info?.state == null) throw this.problem('查询下载进度', 0, '未返回下载任务信息')
    if (failed(info.state)) {
      const reason = this.reason(info.error ?? info.message ?? info.msg)
      failure('OpenList 下载失败或已取消' + (reason ? '：' + reason : ''))
    }
    if (!['2', 'succeeded'].includes(String(info.state).toLowerCase())) return running(id, info.progress)
    // A completed download may still be uploading into the mounted storage.
    if (/transferr?ing|转存|上传/i.test(info.status)) {
      const base = 'task/offline_download_transfer/'
      const transfers = async (path: string) => {
        const res = await this.call('查询上传进度', base + path)
        if (res != null && !Array.isArray(res))
          throw this.problem('查询上传进度', 0, '上传任务响应格式无效')
        return res ?? []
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
      const upload = (await transfers('done')).find((t: any) => related(t) && failed(t.state))
      if (upload) {
        const reason = this.reason(upload.error ?? upload.message ?? upload.msg)
        failure('OpenList 上传失败' + (reason ? '：' + reason : ''))
      }
    }
    return done()
  }
}
