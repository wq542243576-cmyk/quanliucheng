import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import type { TransferRequest } from '../shared/types.js'

export const hash = '0123456789abcdef0123456789abcdef01234567'
export const magnet = 'magnet:?xt=urn:btih:' + hash
export const task: TransferRequest = {
  title: 'Test',
  url: magnet,
  channel: 'openlist',
  target: '/Movies',
  refreshPath: '/Movies',
  refresh: true,
  scan: true,
}
export async function directory() {
  const path = await mkdtemp(join(tmpdir(), 'panflow-'))
  afterEachCleanup.push(() => rm(path, { recursive: true, force: true }))
  return path
}
const afterEachCleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  while (afterEachCleanup.length) await afterEachCleanup.pop()!()
})
export interface Call {
  url: URL
  headers: IncomingMessage['headers']
  method: string
  body: any
}
export async function mock(handler: (call: Call, response: ServerResponse) => unknown) {
  const calls: Call[] = []
  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const call: Call = {
      url: new URL(req.url!, 'http://localhost'),
      headers: req.headers,
      method: req.method!,
      body: raw && req.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : raw,
    }
    calls.push(call)
    const result = await handler(call, res)
    if (result === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    res.end(typeof result === 'string' ? result : JSON.stringify(result))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  afterEachCleanup.push(async () => {
    server.closeAllConnections()
    server.close()
    await once(server, 'close')
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('listen failed')
  return { base: 'http://127.0.0.1:' + addr.port, calls }
}
