import { useState } from 'react'
import { ListChecks, Trash2, RotateCw, Check, CircleAlert } from 'lucide-react'
import { type TaskRecord, channels } from '../shared/types.js'
import { api, type Notify } from './api.js'

const labels = { all: '全部', running: '进行中', completed: '已完成', failed: '失败', queued: '排队中' }
export function Tasks({
  tasks,
  notify,
  refresh,
}: {
  tasks: TaskRecord[]
  notify: Notify
  refresh: () => void
}) {
  const [filter, setFilter] = useState('all')
  const visible = tasks.filter(
    (t) => filter === 'all' || filter === t.status || (filter === 'running' && t.status === 'queued')
  )
  async function action(path: string, retry = false) {
    if (
      !retry &&
      !confirm(path === 'completed' ? '清空所有已完成记录？' : '删除这条记录？远端任务将继续执行。')
    )
      return
    try {
      await api('tasks/' + path, retry ? 'POST' : 'DELETE')
      refresh()
    } catch (e) {
      notify((e as Error).message, true)
    }
  }
  return (
    <div className="stack">
      <div className="between wrap">
        <div className="tabs">
          {(['all', 'running', 'completed', 'failed'] as const).map((k) => (
            <button key={k} className={k === filter ? 'active' : ''} onClick={() => setFilter(k)}>
              {labels[k]}
            </button>
          ))}
        </div>
        <button disabled={!tasks.some((t) => t.status === 'completed')} onClick={() => action('completed')}>
          <Trash2 />
          清空已完成
        </button>
      </div>
      {visible.length === 0 && (
        <div className="empty">
          <div className="orbit">
            <ListChecks />
          </div>
          <h2>暂无任务</h2>
          <p>提交后的转存和下载进度会显示在这里</p>
        </div>
      )}
      {visible.map((t) => (
        <article className="card stack" key={t.id}>
          <div className="between">
            <h3>{t.title}</h3>
            <strong className={t.status}>
              {labels[t.status]} · {t.progress}%
            </strong>
          </div>
          <div className="track">
            <div className={t.status} style={{ width: t.progress + '%' }} />
          </div>
          <div className="between wrap">
            <div className="stack tight flex">
              <div>
                {channels[t.channel]} → {t.target || '默认目录'}
              </div>
              <small>{new Date(t.createdAt).toLocaleString()}</small>
              <div className="badges">
                {Object.entries(t.effects).map(([key, msg]) => (
                  <span className={msg === 'ok' ? 'completed' : 'failed'} key={key}>
                    {msg === 'ok' ? <Check /> : <CircleAlert />}
                    {key === 'jellyfin' ? 'Jellyfin 扫描' : 'OpenList 刷新'}
                    {msg === 'ok' ? '已触发' : msg}
                  </span>
                ))}
              </div>
            </div>
            <div className="row">
              {t.status === 'failed' && (
                <button onClick={() => action(t.id + '/retry', true)}>
                  <RotateCw />
                  重试
                </button>
              )}
              <button className="icon" aria-label="删除记录" onClick={() => action(t.id)}>
                <Trash2 />
              </button>
            </div>
          </div>
          {t.error && (
            <details className="warning">
              <summary>查看错误信息</summary>
              <p>{t.error}</p>
            </details>
          )}
        </article>
      ))}
    </div>
  )
}
