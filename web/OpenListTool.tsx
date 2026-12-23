import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { isOpenListMagnetTool, type OpenListDirectory, type OpenListEntry } from '../shared/types.js'
import { api, openListTools } from './api.js'

export function preferredOpenListTool(provider: string | null, tools: readonly string[], fallback: string) {
  if (provider === 'GuangYaPan' && tools.includes('GuangYaPan')) return 'GuangYaPan'
  return provider && fallback !== 'GuangYaPan' && isOpenListMagnetTool(fallback) && tools.includes(fallback) ? fallback : ''
}

type Lookup = { path?: string; version?: { refreshPath?: string }; loadTools: boolean }

export function useOpenListTarget(path?: string, defaultTool?: string) {
  const [version, setVersion] = useState<Lookup['version']>()
  const loadTools = defaultTool !== undefined
  const request = useMemo(() => ({ path, version, loadTools }), [path, version, loadTools])
  const refreshed = useRef<Lookup['version']>(undefined)
  const [listing, setListing] = useState<{ request: Lookup; data?: OpenListDirectory; error?: string }>()
  const [toolList, setToolList] = useState<{ request: Lookup; data?: string[]; error?: string }>()
  const [selection, setSelection] = useState<{ request: Lookup; tool: string }>()
  useEffect(() => {
    if (!request.path?.startsWith('/')) return
    const path = request.path
    const controller = new AbortController()
    const { signal } = controller
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ path })
      if (request.version?.refreshPath === path && refreshed.current !== request.version) {
        params.set('refresh', 'true')
        refreshed.current = request.version
      }
      const list = request.loadTools
        ? api<OpenListDirectory>('openlist/list?' + params + '&details=true', 'GET', undefined, signal)
        : api<OpenListEntry[]>('openlist/list?' + params, 'GET', undefined, signal)
          .then((entries) => ({ entries, provider: null, write: null }))
      list
        .then((data) => { if (!signal.aborted) setListing({ request, data }) })
        .catch((e: Error) => { if (!signal.aborted) setListing({ request, error: e.message }) })
      if (request.loadTools) {
        openListTools(path, signal)
          .then((data) => { if (!signal.aborted) setToolList({ request, data: data.filter(isOpenListMagnetTool) }) })
          .catch((e: Error) => { if (!signal.aborted) setToolList({ request, error: e.message }) })
      }
    }, 200)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [request])

  const directory = listing?.request === request ? listing : undefined
  const found = toolList?.request === request ? toolList : undefined
  const options = found?.data ?? []
  let problem = ''
  if (loadTools) {
    if (!path?.startsWith('/')) problem = '请输入以 / 开头的 OpenList 目录'
    else if (directory?.error) problem = directory.error
    else if (directory?.data?.write === false) problem = '当前目录只读，请选择可写目录'
    else if (found?.error) problem = found.error
    else if (found?.data && !options.length) problem = '当前目录没有可用的磁力下载工具（SimpleHttp 不支持磁力）'
  }
  const loading = loadTools && !problem && (!directory?.data || !found?.data)
  const tool = problem || loading ? '' : selection?.request === request
    ? selection.tool
    : preferredOpenListTool(directory?.data?.provider ?? null, options, defaultTool ?? '')
  return {
    directory,
    options,
    tool,
    problem,
    loading,
    select: (tool: string) => setSelection({ request, tool: options.includes(tool) ? tool : '' }),
    reload: (refresh = false) => setVersion({ refreshPath: refresh ? path : undefined }),
    canReload: !!path?.startsWith('/'),
  }
}

export function OpenListTool({ lookup }: { lookup: ReturnType<typeof useOpenListTarget> }) {
  const { tool, options, loading, problem, directory, select, reload, canReload } = lookup
  const note = problem || (loading
    ? '正在确认目录权限和可用工具…'
    : directory?.data?.write === null ? 'OpenList 未提供当前目录的写入权限信息' : '')
  return (
    <div className="stack tight">
      <div className="row openListTools">
        <label className="flex">
          离线下载工具
          <select value={tool} disabled={loading || !!problem} onChange={(e) => select(e.target.value)}>
            <option value="">请选择支持磁力的工具</option>
            {options.map((name) => (
              <option key={name} value={name}>{name === 'GuangYaPan' ? 'GuangYaPan（光鸭原生）' : name}</option>
            ))}
          </select>
        </label>
        <button type="button" disabled={!canReload || loading} onClick={() => reload()}>
          <RefreshCw />
          重新获取
        </button>
      </div>
      {note && <small role="status" className={problem ? 'bad' : undefined}>{note}</small>}
    </div>
  )
}
