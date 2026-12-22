import type { TransferRequest } from '../../../shared/types.js'
import { Problem } from '../../utils/http.js'

export interface Progress {
  done: boolean
  progress: number
  id?: string
}
export interface Client {
  test(): Promise<void>
  start(task: TransferRequest): Promise<Progress>
  check?(id: string, task: TransferRequest): Promise<Progress>
}
export const done = (): Progress => ({ done: true, progress: 100 })
export function running(id: string, progress = 0): Progress {
  if (!id) throw new Problem('服务未返回可追踪的任务 ID，请在目标端确认结果', 502)
  return { id: String(id), done: false, progress: Math.min(99, Math.max(0, Math.round(progress) || 0)) }
}
export class RemoteFailure extends Problem {}
export function failure(reason: string): never {
  throw new RemoteFailure(reason, 502)
}
