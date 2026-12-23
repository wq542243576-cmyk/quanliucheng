import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Search,
  BookOpen,
  ListChecks,
  Settings2,
  Sun,
  Moon,
  LogOut,
  CheckCircle2,
  CircleAlert,
  Server,
  Lock,
  PanelLeft,
} from 'lucide-react'
import { type Health, type AppSettings, type TaskRecord } from '../shared/types.js'
import { api } from './api.js'
import { SearchPage } from './SearchPage.js'
import { Settings } from './Settings.js'
import { Tasks } from './Tasks.js'
import { Guide } from './Guide.js'
import './tokens.css'
import './style.css'

const pages = [
  { name: '资源搜索', icon: Search },
  { name: '任务中心', icon: ListChecks },
  { name: '系统设置', icon: Settings2 },
  { name: '使用说明', icon: BookOpen },
]
const logo = (
  <div className="logo">
    <img src="/mark.svg" alt="" width="35" />
    PanFlow
  </div>
)
function App() {
  const [page, setPage] = useState(0)
  const [light, setLight] = useState(localStorage.theme === 'light')
  const [login, setLogin] = useState(false)
  const [password, setPassword] = useState('')
  const [health, setHealth] = useState<Health>()
  const [settings, setSettings] = useState<AppSettings>()
  const [tasks, setTasks] = useState<TaskRecord[]>([])
  const [toast, setToast] = useState({ text: '', bad: false })
  const timeout = useRef<number>(undefined)
  const active = tasks.filter((t) => t.status === 'running' || t.status === 'queued').length
  function notify(text: string, bad = false) {
    clearTimeout(timeout.current)
    setToast({ text, bad })
    timeout.current = window.setTimeout(() => setToast({ text: '', bad: false }), 3600)
  }
  const error = (e: Error) => notify(e.message, true)
  const loadTasks = () => api<TaskRecord[]>('tasks').then(setTasks).catch(error)
  function init() {
    api<Health>('health').then(setHealth).catch(error)
    api<AppSettings>('settings')
      .then((s) => {
        setSettings(s)
        setLogin(false)
        void loadTasks()
      })
      .catch(error)
  }
  useEffect(() => {
    function logout() {
      setSettings(undefined)
      setLogin(true)
      setPage(0)
      setTasks([])
    }
    window.addEventListener('unauthorized', logout)
    init()
    return () => window.removeEventListener('unauthorized', logout)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.theme = light ? 'light' : 'dark'
  }, [light])
  useEffect(() => {
    document.title = pages[page].name + ' · PanFlow'
    window.scrollTo(0, 0)
    if (page === 1) void loadTasks()
    if (page === 2) api<Health>('health').then(setHealth).catch(error)
  }, [page])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(loadTasks, 4500)
    return () => clearInterval(timer)
  }, [active])
  const ToastIcon = toast.bad ? CircleAlert : CheckCircle2
  return (
    <>
      {toast.text && (
        <div role="status" className={'toast ' + (toast.bad ? 'bad' : '')}>
          <ToastIcon />
          {toast.text}
        </div>
      )}
      {login ? (
        <div className="center">
          <form
            className="card login stack"
            onSubmit={async (e) => {
              e.preventDefault()
              try {
                await api('login', 'POST', { password })
                setPassword('')
                init()
              } catch (e) {
                error(e as Error)
              }
            }}
          >
            {logo}
            <h2>登录家庭服务器</h2>
            <input
              required
              type="password"
              autoComplete="current-password"
              aria-label="面板密码"
              placeholder="面板密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button className="primary">
              <Lock />
              登录
            </button>
          </form>
        </div>
      ) : !settings ? (
        <div className="center">
          <button onClick={init}>重新连接 PanFlow</button>
        </div>
      ) : (
        <>
          <aside>
            {logo}
            <nav>
              {pages.map(({ name, icon: Icon }, i) => (
                <button key={name} className={page === i ? 'active' : ''} onClick={() => setPage(i)}>
                  <Icon />
                  {name}
                  {i === 1 && !!active && <b>{active}</b>}
                </button>
              ))}
            </nav>
            <div className="server">
              <div>
                <Server /> 本地服务 <i className="dot ok" />
              </div>
              <small>
                PanFlow v{health?.version} · {health?.rssMB} MB
              </small>
            </div>
          </aside>
          <main>
            <header>
              <div className="row">
                <PanelLeft className="muted" />
                <h1>{pages[page].name}</h1>
              </div>
              <div className="row">
                <button
                  className="icon"
                  onClick={() => setLight(!light)}
                  aria-label="切换主题"
                  title={light ? '深色主题' : '浅色主题'}
                >
                  {light ? <Moon /> : <Sun />}
                </button>
                {settings.password && (
                  <button
                    className="icon"
                    aria-label="退出登录"
                    title="退出登录"
                    onClick={async () => {
                      try {
                        await api('logout', 'POST')
                        window.dispatchEvent(new Event('unauthorized'))
                      } catch (e) {
                        error(e as Error)
                      }
                    }}
                  >
                    <LogOut />
                  </button>
                )}
              </div>
            </header>
            <div hidden={page !== 0}>
              <SearchPage
                settings={settings}
                setSettings={setSettings}
                notify={notify}
                refresh={loadTasks}
                go={setPage}
              />
            </div>
            {page === 1 && <Tasks tasks={tasks} settings={settings} refresh={loadTasks} notify={notify} />}
            {page === 2 && (
              <Settings data={settings} setData={setSettings} notify={notify} health={health} />
            )}
            {page === 3 && <Guide />}
          </main>
        </>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
