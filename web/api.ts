import type { SearchResponse } from '../shared/types.js'

export async function api<T>(path: string, method = 'GET', payload: unknown = {}, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/api/' + path, {
    method,
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(payload),
  })
  if (res.status === 401) window.dispatchEvent(new Event('unauthorized'))
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || '请求失败')
  return data
}
export function searchResources(query: string, refresh: boolean, signal: AbortSignal) {
  return api<SearchResponse>('search', 'POST', { query, refresh }, signal)
}
export function openListTools(path: string, signal?: AbortSignal) {
  return api<string[]>('openlist/tools?' + new URLSearchParams({ path }), 'GET', undefined, signal)
}
export function bytes(n?: number) {
  if (!n || n < 0) return ''
  const i = Math.max(0, Math.min(4, Math.floor(Math.log(n) / Math.log(1024))))
  return +(n / 1024 ** i).toFixed(2) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][i]
}
export type Notify = (text: string, bad?: boolean) => void
export async function copy(text: string, notify: Notify) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text)
    else {
      const input = document.createElement('textarea')
      input.value = text
      document.body.append(input)
      input.select()
      const success = document.execCommand('copy')
      input.remove()
      if (!success) throw new Error()
    }
    notify('已复制到剪贴板')
  } catch {
    notify('复制失败，请手动复制', true)
  }
}
