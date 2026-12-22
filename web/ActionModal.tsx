import { useEffect, useRef, useState } from 'react'
import { X, Folder, FolderPlus, Star, ChevronRight, ArrowRight, CloudUpload, Copy } from 'lucide-react'
import {
  channels,
  configured,
  platforms,
  type Channel,
  type AppSettings,
  type SearchResult,
  type OpenListEntry,
} from '../shared/types.js'
import { api, copy, type Notify } from './api.js'

function Directory({
  path,
  onSelect,
  favorites,
}: {
  path: string
  onSelect: (p: string) => void
  favorites: string[]
}) {
  const [folders, setFolders] = useState<OpenListEntry[]>()
  const [newFolder, setNewFolder] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [version, refresh] = useState(0)
  const crumbs = path.split('/').filter(Boolean)
  const child = (value: string) => path.replace(/\/$/, '') + '/' + value
  useEffect(() => {
    let live = true
    setFolders(undefined)
    setError('')
    const t = setTimeout(() => {
      api<OpenListEntry[]>('openlist/list?path=' + encodeURIComponent(path) + '&refresh=' + (version > 0))
        .then((list) => {
          if (live) setFolders(list.filter((f) => f.is_dir))
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
    }, 200)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [path, version])
  return (
    <div className="browser stack">
      {!!favorites.length && (
        <div className="badges">
          {favorites.map((p) => (
            <button key={p} onClick={() => onSelect(p)}>
              <Star />
              {p}
            </button>
          ))}
        </div>
      )}
      <div className="row">
        <div className="crumbs flex">
          <button onClick={() => onSelect('/')}>根目录</button>
          {crumbs.map((n, i) => (
            <span key={i}>
              <ChevronRight />
              <button onClick={() => onSelect('/' + crumbs.slice(0, i + 1).join('/'))}>{n}</button>
            </span>
          ))}
        </div>
        <button className="icon" aria-label="新建文件夹" onClick={() => setNewFolder(!newFolder)}>
          <FolderPlus />
        </button>
      </div>
      {newFolder && (
        <div className="row">
          <input placeholder="文件夹名称" value={name} onChange={(e) => setName(e.target.value)} />
          <button
            disabled={!name.trim() || /[\\/]/.test(name) || /^\.+$/.test(name.trim())}
            onClick={async () => {
              try {
                await api('openlist/mkdir', 'POST', { path: child(name.trim()) })
                setName('')
                setNewFolder(false)
                refresh(version + 1)
              } catch (e) {
                setError((e as Error).message)
              }
            }}
          >
            创建
          </button>
        </div>
      )}
      {error ? (
        <small className="bad">{error}</small>
      ) : !folders ? (
        <small>正在读取目录…</small>
      ) : !folders.length ? (
        <small>当前目录没有子文件夹</small>
      ) : (
        <div className="files">
          {folders.map((f) => (
            <button key={f.name} onClick={() => onSelect(child(f.name))}>
              <Folder />
              {f.name}
              <ChevronRight />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
export function ActionModal({
  initial,
  settings,
  close,
  success,
  configure,
  notify,
}: {
  initial: SearchResult | null
  settings: AppSettings
  close: () => void
  success: () => void
  configure: () => void
  notify: Notify
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [raw, setRaw] = useState('')
  const [item, setItem] = useState(initial)
  const [code, setCode] = useState(initial?.code || '')
  const [channel, setChannel] = useState<Channel>()
  const [target, setTarget] = useState('')
  const [path, setPath] = useState(settings.openlist.path)
  const [refresh, setRefresh] = useState(configured(settings, 'openlist') && settings.openlist.refresh)
  const [scan, setScan] = useState(configured(settings, 'jellyfin') && settings.jellyfin.scan)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const choices: Channel[] =
    item?.type === 'magnet'
      ? ['openlist', 'pikpak', 'aria2', 'qbittorrent']
      : item?.platform === 'quark' || item?.platform === 'aliyun'
        ? [item.platform]
        : []
  function choose(c: Channel) {
    setChannel(c)
    const config = settings[c]
    setTarget('folderId' in config ? config.folderId : config.path)
    setError('')
  }
  useEffect(() => {
    const d = dialog.current!
    d.showModal()
    return () => d.close()
  }, [])
  useEffect(() => {
    if (!item) return
    setCode(item.code || '')
    const first = choices.find((c) => configured(settings, c)) || choices[0]
    if (first) choose(first)
  }, [item])
  useEffect(() => {
    if (!raw || initial) return
    let live = true
    const timer = setTimeout(() => {
      api<SearchResult>('parse', 'POST', { text: raw })
        .then((r) => {
          if (live) setItem(r)
        })
        .catch((e) => {
          if (live) setError(e.message)
        })
    }, 320)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [raw])
  const viaOpenList = channel === 'openlist'
  async function submit() {
    setBusy(true)
    setError('')
    try {
      await api('tasks', 'POST', {
        title: item!.title,
        url: item!.url,
        code,
        channel,
        target,
        refreshPath: viaOpenList ? target || settings.openlist.path : path,
        refresh,
        scan,
      })
      notify('已添加到任务中心')
      success()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <dialog className="card stack" ref={dialog} onCancel={close} aria-label="添加任务">
      <div className="between">
        <h2>{!initial ? '粘贴链接直存' : item?.type === 'magnet' ? '一键下载' : '一键转存'}</h2>
        <button className="icon" aria-label="关闭" onClick={close}>
          <X />
        </button>
      </div>
      {!initial && (
        <textarea
          autoFocus
          placeholder="粘贴网盘链接和提取码，或 magnet:?xt=…"
          value={raw}
          onChange={(e) => {
            setRaw(e.target.value)
            setError('')
            setItem(null)
            setChannel(undefined)
          }}
        />
      )}
      {item && (
        <>
          <div className="summary">
            <strong>{platforms[item.platform]}</strong> · {item.title}
          </div>
          {item.type === 'drive' && (
            <label>
              提取码
              <input
                placeholder="无需提取码可留空"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          {!choices.length ? (
            <>
              <p>该平台暂不支持直存，可复制分享信息在网盘中打开。</p>
              <button
                onClick={async () => {
                  close()
                  await copy(item.url + (code ? ' 提取码 ' + code : ''), notify)
                }}
              >
                <Copy />
                复制分享信息
              </button>
            </>
          ) : (
            <>
              <div className="stack tight">
                执行通道
                <div className="choices">
                  {choices.map((c) => (
                    <button className={channel === c ? 'chosen' : ''} key={c} onClick={() => choose(c)}>
                      {channels[c]} <small>{configured(settings, c) ? '已配置' : '未配置'}</small>
                    </button>
                  ))}
                </div>
              </div>
              {channel &&
                (configured(settings, channel) ? (
                  <>
                    <label>
                      {viaOpenList
                        ? 'OpenList 目标目录'
                        : channel === 'aria2' || channel === 'qbittorrent'
                          ? '下载器保存路径'
                          : '网盘目标文件夹 ID'}
                      <input
                        value={target}
                        placeholder="留空使用服务默认目录"
                        onChange={(e) => setTarget(e.target.value)}
                      />
                    </label>
                    {viaOpenList && target.startsWith('/') && (
                      <Directory
                        path={target}
                        onSelect={setTarget}
                        favorites={settings.openlist.favorites}
                      />
                    )}
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={refresh}
                        disabled={!configured(settings, 'openlist')}
                        onChange={(e) => setRefresh(e.target.checked)}
                      />
                      完成后刷新 OpenList 目录
                    </label>
                    {!viaOpenList && refresh && (
                      <>
                        <label>
                          对应的 OpenList 挂载路径
                          <input value={path} onChange={(e) => setPath(e.target.value)} />
                        </label>
                        {path.startsWith('/') && (
                          <Directory path={path} onSelect={setPath} favorites={settings.openlist.favorites} />
                        )}
                      </>
                    )}
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={scan}
                        disabled={!configured(settings, 'jellyfin')}
                        onChange={(e) => setScan(e.target.checked)}
                      />
                      触发 Jellyfin 媒体库扫描
                    </label>
                    <button className="primary" disabled={busy} onClick={submit}>
                      {busy ? (
                        '正在提交…'
                      ) : (
                        <>
                          <CloudUpload />
                          {item.type === 'magnet' ? '确认下载' : '确认转存'}
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <button onClick={configure}>
                    前往设置配置通道
                    <ArrowRight />
                  </button>
                ))}
            </>
          )}
        </>
      )}
      {error && <div className="warning">{error}</div>}
    </dialog>
  )
}
