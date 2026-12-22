import { useEffect, useState } from 'react'
import {
  Search,
  ClipboardPaste,
  History,
  Trash2,
  HardDrive,
  Magnet,
  Copy,
  Download,
  CloudUpload,
  Radio,
  FolderSearch,
  ArrowUpDown,
  Settings2,
  RefreshCw,
  Link2,
  Users,
  CalendarDays,
  Plus,
  X,
} from 'lucide-react'
import {
  platforms,
  recommendedSearchUpdate,
  type AppSettings,
  type SearchResult,
  type SearchResponse,
  type SearchKind,
  type Sort,
} from '../shared/types.js'
import { api, copy, bytes, searchResources, type Notify } from './api.js'
import { ActionModal } from './ActionModal.js'

const kinds = { all: '全部', drive: '网盘', magnet: '磁力' }
export function SearchPage({
  settings,
  setSettings,
  notify,
  refresh,
  go,
}: {
  settings: AppSettings
  setSettings: (settings: AppSettings) => void
  notify: Notify
  refresh: () => void
  go: (page: number) => void
}) {
  const [query, setQuery] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [type, setType] = useState<SearchKind>('all')
  const [platform, setPlatform] = useState('')
  const [sort, setSort] = useState<Sort>('relevance')
  const [response, setResponse] = useState<SearchResponse>()
  const [keyword, setKeyword] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [action, setAction] = useState<SearchResult | null>()
  const [limit, setLimit] = useState(30)
  const sources = settings.search.sources.filter((s) => s.enabled)
  const upgrade = recommendedSearchUpdate(settings.search)
  async function addSources() {
    if (upgrade.error) return notify(upgrade.error, true)
    setAdding(true)
    try {
      setSettings(await api<AppSettings>('settings', 'PUT', { search: upgrade.patch }))
      notify('推荐源已保存，可以立即重新搜索')
    } catch (e) {
      notify((e as Error).message, true)
    } finally {
      setAdding(false)
    }
  }
  useEffect(() => {
    api<string[]>('history')
      .then(setHistory)
      .catch((e) => notify(e.message, true))
  }, [])
  useEffect(() => {
    setResponse(undefined)
    setKeyword('')
  }, [settings])
  async function search(q: string, kind = type, drive = platform, order = sort, forceRefresh = false) {
    const text = q.trim()
    if (!text || busy || adding) return
    setQuery(text)
    setError('')
    setBusy(true)
    try {
      if (/https?:\/\/|magnet:\?/i.test(text)) {
        setAction(await api<SearchResult>('parse', 'POST', { text }))
        return
      }
      setKeyword(text)
      setLimit(30)
      setHistory([text, ...history.filter((h) => h !== text)].slice(0, 20))
      setResponse(
        await searchResources({
          query: text,
          type: kind,
          platform: drive || undefined,
          sort: order,
          refresh: forceRefresh,
        })
      )
    } catch (e) {
      setError((e as Error).message)
      setResponse(undefined)
    } finally {
      setBusy(false)
    }
  }
  const results = response?.results
  const failed = response?.sources.filter((s) => s.status !== 'ok') || []
  return (
    <div className="stack">
      <section className="hero card">
        <svg className="waves" viewBox="0 0 640 200" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: 24 }, (_, i) => (
            <path
              key={i}
              d={
                'M0 ' +
                (130 + i * 4) +
                ' C210 ' +
                (245 - i * 5) +
                ' 300 ' +
                (20 + i * 10) +
                ' 460 ' +
                (95 + i * 4) +
                ' S600 ' +
                (195 - i * 11) +
                ' 670 ' +
                (5 + i * 6)
              }
            />
          ))}
        </svg>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault()
            void search(query)
          }}
        >
          <div className="query">
            <Search />
            <input
              aria-label="搜索资源"
              placeholder="搜索电影、剧集、动漫等"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button type="button" className="icon" aria-label="清空关键词" onClick={() => setQuery('')}>
                <X />
              </button>
            )}
            <button className="primary" disabled={busy || adding || !query.trim()}>
              {busy ? '搜索中' : '搜索'}
            </button>
          </div>
          <button type="button" className="paste" onClick={() => setAction(null)}>
            <ClipboardPaste />
            粘贴链接直存
          </button>
        </form>
        <div className="history row">
          <History />
          搜索历史
          {!history.length ? (
            <span>暂无记录</span>
          ) : (
            <>
              <div className="row">
                {history.slice(0, 7).map((text) => (
                  <button key={text} disabled={busy} onClick={() => search(text)}>
                    {text}
                  </button>
                ))}
              </div>
              <button
                className="icon"
                aria-label="清空历史"
                onClick={() =>
                  api<string[]>('history', 'DELETE')
                    .then(setHistory)
                    .catch((e) => notify(e.message, true))
                }
              >
                <Trash2 />
              </button>
            </>
          )}
        </div>
      </section>
      <section className="filters">
        <div className="tabs">
          {(Object.keys(kinds) as SearchKind[]).map((kind) => (
            <button
              key={kind}
              disabled={busy}
              className={type === kind ? 'active' : ''}
              onClick={() => {
                setType(kind)
                setPlatform('')
                void search(keyword, kind, '')
              }}
            >
              {kind === 'drive' ? <HardDrive /> : kind === 'magnet' ? <Magnet /> : null}
              {kinds[kind]}
            </button>
          ))}
        </div>
        <div className="row">
          {type !== 'magnet' && (
            <select
              aria-label="网盘平台"
              disabled={busy}
              value={platform}
              onChange={(e) => {
                setPlatform(e.target.value)
                void search(keyword, type, e.target.value)
              }}
            >
              <option value="">全部网盘</option>
              {Object.entries(platforms)
                .filter(([k]) => k !== 'magnet')
                .map(([k, n]) => (
                  <option key={k} value={k}>
                    {n}
                  </option>
                ))}
            </select>
          )}
          <label className="order">
            <ArrowUpDown />
            <select
              aria-label="排序"
              disabled={busy}
              value={sort}
              onChange={(e) => {
                const order = e.target.value as Sort
                setSort(order)
                void search(keyword, type, platform, order)
              }}
            >
              <option value="relevance">相关性</option>
              <option value="size">体积最大</option>
              <option value="seeders">做种最多</option>
              <option value="time">最新发布</option>
            </select>
          </label>
        </div>
      </section>
      <div className="sources row">
        <Radio />
        搜索源
        {sources.map((s) => {
          const r = !busy && response?.sources.find((x) => x.id === s.id)
          return (
            <span key={s.id} className="row">
              <i className={'dot ' + (busy ? 'wait' : r ? r.status : '')} />
              {s.name}
              {r && (
                <small>
                  {r.count} 条 · {r.duration} ms
                </small>
              )}
            </span>
          )
        })}
        {!sources.length && <button onClick={() => go(2)}>添加搜索源</button>}
        {response?.cached && !busy && <small>来自缓存</small>}
        {!busy && (response?.cached || failed.length > 0) && (
          <button onClick={() => search(keyword, type, platform, sort, true)}>
            <RefreshCw />
            强制刷新
          </button>
        )}
        <button className="icon" title="管理搜索源" aria-label="管理搜索源" onClick={() => go(2)}>
          <Settings2 />
        </button>
      </div>
      {!!upgrade.missing.length && (
        <div className="sourceUpgrade between wrap">
          <div>
            可添加 {upgrade.missing.length} 个磁力和网盘搜索源
            <small>{upgrade.missing.map((s) => s.name).join('、')}
              {upgrade.patch.timeoutMs > settings.search.timeoutMs && ' · 单源超时将调至 15 秒'}
            </small>
          </div>
          <button disabled={adding || busy} onClick={addSources}>
            <Plus />
            {adding ? '保存中…' : '一键添加并保存'}
          </button>
        </div>
      )}
      {busy ? (
        Array.from({ length: 3 }, (_, i) => <div className="card skeleton" key={i} />)
      ) : (
        <>
          {error && <div className="warning">{error}</div>}
          {!!failed.length && (
            <details className="warning">
              <summary>{failed.length} 个搜索源请求失败，点击查看详情</summary>
              {failed.map((s) => (
                <p key={s.id}>
                  {s.name} · {s.error}
                </p>
              ))}
            </details>
          )}
          {results?.length ? (
            <>
              <strong>
                “{keyword}” 的搜索结果 <small>共 {results.length} 条</small>
              </strong>
              {results.slice(0, limit).map((r) => {
                const magnetic = r.type === 'magnet'
                return (
                  <article className="card result" key={r.key}>
                    <div className={'symbol ' + (magnetic ? 'purple' : '')}>
                      {magnetic ? <Magnet /> : <HardDrive />}
                    </div>
                    <div className="flex stack">
                      <h3>{r.title}</h3>
                      <div className="badges">
                        <b>{platforms[r.platform]}</b>
                        {r.tags.map((t) => (
                          <span key={t}>{t}</span>
                        ))}
                        {!!r.size && <span>{bytes(r.size)}</span>}
                        {r.seeders != null && (
                          <span>
                            <Users />
                            {r.seeders} 做种
                          </span>
                        )}
                        {!!r.time && (
                          <small>
                            <CalendarDays />
                            {new Date(r.time).toLocaleDateString()}
                          </small>
                        )}
                        <small>{r.source}</small>
                      </div>
                      <div className="row">
                        <button className="link" onClick={() => copy(r.url, notify)}>
                          <Link2 />
                          复制链接
                        </button>
                        {r.code && (
                          <button className="link" onClick={() => copy(r.code!, notify)}>
                            <Copy />
                            提取码 {r.code}
                          </button>
                        )}
                      </div>
                    </div>
                    <button className="primary" onClick={() => setAction(r)}>
                      {magnetic ? (
                        <>
                          <Download />
                          一键下载
                        </>
                      ) : (
                        <>
                          <CloudUpload />
                          一键转存
                        </>
                      )}
                    </button>
                  </article>
                )
              })}
              {limit < results.length && <button onClick={() => setLimit(limit + 30)}>加载更多</button>}
            </>
          ) : (
            <div className="empty">
              <div className="orbit">
                <FolderSearch />
              </div>
              <h2>{response ? '未找到匹配的资源' : '搜索网盘和磁力资源'}</h2>
              <p>
                {response
                  ? '尝试调整关键词、筛选条件或搜索源'
                  : '输入关键词聚合搜索，或粘贴分享链接直接转存'}
              </p>
            </div>
          )}
        </>
      )}
      {action !== undefined && (
        <ActionModal
          initial={action}
          settings={settings}
          notify={notify}
          close={() => setAction(undefined)}
          configure={() => {
            setAction(undefined)
            go(2)
          }}
          success={() => {
            setAction(undefined)
            refresh()
            go(1)
          }}
        />
      )}
    </div>
  )
}
