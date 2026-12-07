import { useEffect, useState, type FormEvent, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff, KeyRound, LogOut, RefreshCw, Server } from 'lucide-react'
import { DEFAULT_SYNC_SERVER_URL, type AuthSession } from '../shared/auth'
import { formatTimeShort } from '../shared/date'
import { LAST_SERVER_URL_KEY, useAccount } from './account'
import { syncStatusLabel } from './syncStatus'

type Feedback = { ok: boolean; message: string }
type Report = (result: Feedback | null) => void

function lastServerUrl() {
  try {
    return localStorage.getItem(LAST_SERVER_URL_KEY) || DEFAULT_SYNC_SERVER_URL
  } catch {
    return DEFAULT_SYNC_SERVER_URL
  }
}

function PasswordField({ id, label, autoComplete, toggle }: {
  id: string
  label: string
  autoComplete: InputHTMLAttributes<HTMLInputElement>['autoComplete']
  toggle?: boolean
}) {
  const [visible, setVisible] = useState(false)
  return <div className="account-field">
    <label htmlFor={id}>{label}</label>
    <div className="account-password">
      <input id={id} name={id} data-testid={id} autoComplete={autoComplete} required
        type={visible ? 'text' : 'password'} />
      {toggle && <button type="button" aria-label={visible ? '隐藏密码' : '显示密码'}
        aria-pressed={visible} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>}
    </div>
  </div>
}

function fieldValue(fields: FormData, name: string) {
  return String(fields.get(name) ?? '')
}

function SignInForm({ report }: { report: Report }) {
  const { busy, login, register, testServer } = useAccount()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [serverUrl, setServerUrl] = useState(lastServerUrl)
  const [testing, setTesting] = useState(false)
  const [health, setHealth] = useState<Feedback | null>(null)
  const registering = mode === 'register'

  async function testConnection() {
    setTesting(true)
    try {
      const result = await testServer(serverUrl)
      setHealth({ ok: result.ok, message: result.ok ? '连接成功 · DayClear ' + result.version : result.error })
    } finally {
      setTesting(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const account = fieldValue(fields, 'account')
    const password = fieldValue(fields, 'auth-password-input')
    if (registering && fieldValue(fields, 'auth-confirm-password-input') !== password) {
      report({ ok: false, message: '两次输入的密码不一致，请重新确认。' })
      return
    }
    report(null)
    report(registering
      ? await register({ serverUrl, account, password, displayName: fieldValue(fields, 'displayName') })
      : await login({ serverUrl, account, password }))
  }

  return <>
    <p>可选登录自托管同步服务，电脑与手机自动合并待办与复盘；不登录也可完整离线使用。</p>
    <div className="account-modes" role="group" aria-label="登录或注册">
      {(['login', 'register'] as const).map(option => <button key={option} disabled={busy} type="button"
        data-testid={'auth-mode-' + option} aria-pressed={mode === option}
        onClick={() => { setMode(option); report(null) }}>{option === 'login' ? '登录' : '注册新账号'}</button>)}
    </div>
    <form className="account-form" onSubmit={submit}>
      <div className="account-field">
        <label htmlFor="auth-server-input">服务器地址</label>
        <div className="account-server-row">
          <input id="auth-server-input" data-testid="auth-server-input" value={serverUrl} inputMode="url"
            required disabled={busy || testing} spellCheck={false} autoCapitalize="none"
            onChange={event => { setServerUrl(event.target.value); setHealth(null) }} />
          <button type="button" data-testid="auth-test-server-btn" className="quiet-btn"
            disabled={busy || testing || !serverUrl.trim()} onClick={testConnection}>测试连接</button>
        </div>
        {(testing || health) && <span className="account-server-status" data-testid="auth-server-status"
          role={testing || health?.ok ? 'status' : 'alert'}>{testing ? '正在连接…' : health?.message}</span>}
      </div>
      <label className="account-field">账号
        <input data-testid="auth-account-input" name="account" placeholder="用户名或邮箱" required
          autoComplete="username" spellCheck={false} autoCapitalize="none" />
      </label>
      {registering && <label className="account-field">显示名称（可选）
        <input data-testid="auth-displayname-input" name="displayName" placeholder="显示名称（可选）" autoComplete="nickname" />
      </label>}
      <PasswordField key={mode} id="auth-password-input" label="密码" toggle
        autoComplete={registering ? 'new-password' : 'current-password'} />
      {registering && <PasswordField id="auth-confirm-password-input" label="确认密码" autoComplete="new-password" />}
      <button className="primary" data-testid="auth-submit-btn" disabled={busy || testing}>
        {registering ? '注册并开启云同步' : '登录并同步本机数据'}
      </button>
    </form>
    <p className="account-note">登录会自动将本机现有待办与云端智能合并，不会覆盖本地主题和界面偏好。</p>
    <details className="account-selfhost-tip">
      <summary>如何自建同步服务？</summary>
      <p>在电脑上的项目目录运行 <code>pnpm server</code>。手机连接同一 Wi-Fi 后，填写终端显示的局域网地址，例如 <code>http://192.168.x.x:3789</code>。</p>
    </details>
  </>
}

function Profile({ session, report }: { session: AuthSession; report: Report }) {
  const { status, busy, login, logout, changePassword, syncNow } = useAccount()
  const [changingPassword, setChangingPassword] = useState(false)
  const expired = status === 'expired'

  async function reauthenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = fieldValue(new FormData(event.currentTarget), 'account-reauth-password')
    const result = await login({ serverUrl: session.serverUrl, account: session.user.account, password })
    report(result)
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const result = await changePassword({
      currentPassword: fieldValue(fields, 'account-current-password'),
      newPassword: fieldValue(fields, 'account-new-password'),
    })
    if (result.ok) setChangingPassword(false)
    report(result)
  }

  return <>
    <div className="account-profile-card" data-testid="account-profile-card">
      <div className="account-profile-head">
        <span className="account-avatar" data-testid="account-avatar" aria-hidden="true">
          {Array.from(session.user.displayName)[0]?.toUpperCase()}
        </span>
        <div className="account-identity">
          <h3>{session.user.displayName}</h3>
          <span>@{session.user.account}</span>
        </div>
        <span className="account-sync-badge" data-testid="account-sync-status" data-sync-status={status} role="status">
          {syncStatusLabel[status]}
        </span>
      </div>
      <div className="account-sync-detail">
        <div><Server aria-label="同步服务器" size={14} /><span>{session.serverUrl}</span></div>
        <p>{session.lastSyncedAt ? `上次同步：${formatTimeShort(session.lastSyncedAt)} · 云端版本 #${session.lastRevision}` : '等待首次同步'}</p>
      </div>
      {expired && <form className="account-form account-inline-form" onSubmit={reauthenticate}>
        <PasswordField id="account-reauth-password" label="重新验证密码" autoComplete="current-password" />
        <button className="primary" data-testid="account-reauth-submit" disabled={busy}>验证并恢复同步</button>
      </form>}
    </div>
    <div className="account-actions">
      <button className="primary" data-testid="account-sync-now-btn" disabled={busy || status === 'syncing' || expired}
        onClick={async () => {
          report(null)
          const result = await syncNow()
          if (result.ok) report({ ok: true, message: '已同步至云端版本 #' + result.revision })
        }}><RefreshCw size={14} />立即同步</button>
      <button className="quiet-btn" data-testid="account-change-password-toggle" disabled={busy || expired}
        aria-expanded={changingPassword && !expired} onClick={() => { setChangingPassword(!changingPassword); report(null) }}>
        <KeyRound size={14} />修改密码
      </button>
      <button data-testid="account-logout-btn" disabled={busy} onClick={async () => report(await logout())}>
        <LogOut size={14} />退出登录
      </button>
    </div>
    {changingPassword && !expired && <form className="account-form account-inline-form" onSubmit={updatePassword}>
      <PasswordField id="account-current-password" label="当前密码" autoComplete="current-password" />
      <PasswordField id="account-new-password" label="新密码（6 至 128 个字符）" autoComplete="new-password" />
      <button className="primary" data-testid="account-change-password-submit" disabled={busy}>保存新密码</button>
    </form>}
    <p className="account-note">退出登录仅停止云端同步，不会删除本机已保存的待办、模板与复盘。</p>
  </>
}

export function AccountPanel() {
  const { ready, session, errorMessage } = useAccount()
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  useEffect(() => { setFeedback(null) }, [errorMessage, session?.serverUrl, session?.user.id])
  const error = feedback?.ok === false ? feedback.message : errorMessage
  const message = error || feedback?.message
  return <section className="account-panel" aria-label="账号同步">
    {!ready ? <p role="status">正在读取账号…</p> : session
      ? <Profile session={session} report={setFeedback} />
      : <SignInForm report={setFeedback} />}
    {message && <p className="account-feedback" role={error ? 'alert' : 'status'}
      data-testid="account-feedback">{message}</p>}
  </section>
}
