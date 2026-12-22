import type { ProxyAgent } from 'undici'

export class Problem extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message)
  }
}
export function message(error: unknown) {
  return error instanceof Problem ? error.message : '操作失败，请检查配置和网络'
}
export function httpUrl(value: string, allowCredentials = false) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Problem('地址格式错误')
  }
  if (!['http:', 'https:'].includes(url.protocol) || (!allowCredentials && (url.username || url.password))) {
    throw new Problem('服务地址只允许 HTTP/HTTPS，请单独填写凭据')
  }
  return url
}
export function endpoint(base: string, path: string) {
  return base.replace(/\/+$/, '') + path
}

type Options = RequestInit & {
  timeout?: number
  proxy?: string
  json?: unknown
  acceptStatuses?: number[]
  allowCredentials?: boolean
}
let agent: ProxyAgent | undefined
let activeProxy = ''
export async function closeProxy() {
  const prev = agent
  agent = undefined
  activeProxy = ''
  await prev?.close()
}
export async function request(url: string | URL, options: Options = {}) {
  const { timeout = 12000, proxy, json, acceptStatuses, allowCredentials, ...opts } = options
  const signal = AbortSignal.any([AbortSignal.timeout(timeout), ...(opts.signal ? [opts.signal] : [])])
  const headers = new Headers(opts.headers)
  if (json !== undefined) {
    headers.set('content-type', 'application/json')
    opts.body = JSON.stringify(json)
  }
  const target = httpUrl(String(url), allowCredentials)
  try {
    if (target.username || target.password) {
      const auth = decodeURIComponent(target.username) + ':' + decodeURIComponent(target.password)
      if (!headers.has('authorization'))
        headers.set('authorization', 'Basic ' + Buffer.from(auth).toString('base64'))
      target.username = target.password = ''
    }
    if (proxy && proxy !== activeProxy) {
      const { ProxyAgent } = await import('undici')
      if (proxy !== activeProxy) {
        const next = new ProxyAgent(httpUrl(proxy, true).href)
        void agent?.close().catch(() => {})
        agent = next
        activeProxy = proxy
      }
    }
    const init = {
      ...opts,
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      signal,
      headers,
      redirect: opts.redirect === 'manual' ? 'manual' as const : 'error' as const,
      ...(proxy && { dispatcher: agent }),
    }
    const res = await fetch(target, init)
    if (!res.ok && !acceptStatuses?.includes(res.status)) {
      await res.body?.cancel()
      throw new Problem('上游 HTTP ' + res.status, 502)
    }
    const chunks: Buffer[] = []
    let bytes = 0
    if (res.body) {
      const reader = res.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > 4 * 1024 * 1024) {
          await reader.cancel()
          throw new Problem('响应超过 4 MiB 限制', 502)
        }
        chunks.push(Buffer.from(value))
      }
    }
    const text = Buffer.concat(chunks).toString()
    return {
      status: res.status,
      text,
      headers: res.headers,
      json() {
        try {
          return JSON.parse(text)
        } catch {
          throw new Problem('上游返回的不是有效 JSON', 502)
        }
      },
    }
  } catch (error) {
    if (error instanceof Problem) throw error
    throw new Problem(signal.aborted ? '请求超时' : '连接失败，请检查地址、网络或证书', 502)
  }
}
export async function json(url: string | URL, options?: Options) {
  return (await request(url, options)).json()
}
