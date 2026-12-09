import { useEffect, useState, type FormEvent, type InputHTMLAttributes } from 'react'
import { Eye, EyeOff, KeyRound, LogOut, RefreshCw, Server } from 'lucide-react'
import { validateSupabaseKey, type AuthSession } from '../shared/auth'
import { DEFAULT_SUPABASE_PUBLISHABLE_KEY, DEFAULT_SUPABASE_URL } from '../shared/supabaseConfig'
import { formatTimeShort } from '../shared/date'
import { readServicePreferences, rememberService, useAccount, type SyncService } from './account'
import { syncStatusLabel } from './syncStatus'

type Feedback = { ok: boolean; message: string }
type Report = (result: Feedback | null) => void

type Preferences = ReturnType<typeof readServicePreferences>
function selectedService(prefs: Preferences): SyncService {
  return prefs.provider === 'supabase'
    ? { provider: 'supabase', serverUrl: prefs.supabaseUrl, publishableKey: prefs.publishableKey }
    : { provider: 'self-hosted', serverUrl: prefs.selfHostedUrl }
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
  const { busy, login, register, testServer, resendConfirmation } = useAccount()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [prefs, setPrefs] = useState(readServicePreferences)
  const [account, setAccount] = useState('')
  const [notice, setNotice] = useState<(Feedback & { email: string }) | null>(null)
  const [testing, setTesting] = useState(false)
  const [health, setHealth] = useState<Feedback | null>(null)
  const registering = mode === 'register'
  const service = selectedService(prefs)
  const supabase = service.provider === 'supabase'
  const customized = prefs.supabaseUrl !== DEFAULT_SUPABASE_URL || prefs.publishableKey !== DEFAULT_SUPABASE_PUBLISHABLE_KEY
  const locked = busy || testing

  function configure(changes: Partial<Preferences>, persist = false) {
    const next = { ...prefs, ...changes }
    setPrefs(next)
    if (persist) rememberService(selectedService(next))
    setHealth(null)
    setNotice(null)
    report(null)
  }

  async function testConnection() {
    setTesting(true)
    try {
      setHealth(await testServer(service))
    } finally {
      setTesting(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const password = fieldValue(fields, 'auth-password-input')
    setNotice(null)
    if (registering && fieldValue(fields, 'auth-confirm-password-input') !== password) {
      report({ ok: false, message: '两次输入的密码不一致，请重新确认。' })
      return
    }
    report(null)
    const credentials = { ...service, account, password }
    const result = registering
      ? await register({ ...credentials, displayName: fieldValue(fields, 'displayName') })
      : await login(credentials)
    if (result.needsEmailConfirmation || result.emailNotConfirmed) {
      const email = account.trim().toLowerCase()
      setMode('login')
      setAccount(email)
      setNotice({ ...result, email })
    } else {
      report(result)
    }
  }

  return <>
    <p>{supabase ? '使用邮箱登录 Supabase 云同步' : '登录自托管同步服务'}，在电脑与手机间同步待办和复盘。也可继续离线使用。</p>
    <div className="account-modes" role="group" aria-label="登录或注册">
      {(['login', 'register'] as const).map(option => <button key={option} disabled={locked} type="button"
        data-testid={'auth-mode-' + option} aria-pressed={mode === option}
        onClick={() => { setMode(option); setNotice(null); report(null) }}>{option === 'login' ? '登录' : '注册新账号'}</button>)}
    </div>
    <form className="account-form" onSubmit={submit}>
      <label className="account-field">{supabase ? '邮箱' : '账号'}
        <input data-testid="auth-account-input" name="account" placeholder={supabase ? '邮箱地址' : '用户名或邮箱'} required
          type={supabase ? 'email' : 'text'} maxLength={64} value={account} disabled={locked}
          onChange={event => { setAccount(event.target.value); setNotice(null); report(null) }}
          autoComplete="username" spellCheck={false} autoCapitalize="none" />
      </label>
      {registering && <label className="account-field">显示名称（可选）
        <input data-testid="auth-displayname-input" name="displayName" placeholder="显示名称（可选）" autoComplete="nickname" />
      </label>}
      <PasswordField key={mode + service.provider} id="auth-password-input" label="密码" toggle
        autoComplete={registering ? 'new-password' : 'current-password'} />
      {registering && <PasswordField id="auth-confirm-password-input" label="确认密码" autoComplete="new-password" />}
      <button className="primary" data-testid="auth-submit-btn" disabled={locked}>
        {registering ? '注册并开启云同步' : '登录并同步本机数据'}
      </button>
    </form>
    {notice && service.provider === 'supabase' && <div className="account-confirmation" data-testid="auth-confirmation-notice">
      <p data-testid="account-feedback" role={notice.ok ? 'status' : 'alert'}>{notice.message}</p>
      <button type="button" className="quiet-btn" data-testid="auth-resend-email-btn" disabled={locked}
        onClick={async () => {
          const result = await resendConfirmation({ ...service, email: notice.email })
          setNotice({ ...result, email: notice.email })
        }}>重新发送验证邮件</button>
    </div>}
    <details className="account-server-config" data-testid="auth-server-config" aria-label="同步服务设置">
      <summary>同步服务：{supabase ? (customized ? 'Supabase 云端（自定义）' : 'Supabase 云端（默认）') : '自托管服务'}</summary>
      <div className="account-server-fields">
        <div className="account-modes" role="group" aria-label="同步服务">
          {(['supabase', 'self-hosted'] as const).map(provider => <button key={provider} type="button"
            disabled={locked} data-testid={'auth-provider-' + provider} aria-pressed={service.provider === provider}
            onClick={() => configure({ provider }, true)}>{provider === 'supabase' ? 'Supabase 云端' : '自托管服务'}</button>)}
        </div>
        <label className="account-field">{supabase ? 'Supabase 项目 URL' : '服务器地址'}
          <input id="auth-server-input" data-testid="auth-server-input" inputMode="url" value={service.serverUrl}
            disabled={locked} autoComplete="off" spellCheck={false} autoCapitalize="none"
            onBlur={() => rememberService(service)}
            onChange={event => configure(supabase ? { supabaseUrl: event.target.value } : { selfHostedUrl: event.target.value })} />
        </label>
        {supabase ? <label className="account-field">Publishable Key（公钥）
          <textarea data-testid="auth-supabase-key-input" value={prefs.publishableKey} disabled={locked}
            rows={2} wrap="soft" aria-invalid={!!validateSupabaseKey(prefs.publishableKey)}
            aria-describedby={health?.ok === false ? 'auth-server-status' : undefined}
            spellCheck={false} autoComplete="off" autoCapitalize="none" onBlur={() => rememberService(service)}
            onChange={event => {
              const publishableKey = event.target.value
              configure({ publishableKey })
              const error = validateSupabaseKey(publishableKey)
              if (error) setHealth({ ok: false, message: error })
            }} />
        </label> : <p className="account-note">在电脑的项目目录运行 <code>pnpm server</code>。手机连接同一 Wi-Fi 后，填写终端显示的局域网地址。</p>}
        <div className="account-server-actions">
          <button type="button" data-testid="auth-test-server-btn" className="quiet-btn"
            disabled={locked || !service.serverUrl.trim()} onClick={testConnection}>测试连接</button>
          {supabase && customized && <button type="button" disabled={locked}
            onClick={() => configure({ supabaseUrl: DEFAULT_SUPABASE_URL, publishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY }, true)}>恢复默认</button>}
        </div>
        {(testing || health) && <span className="account-server-status" id="auth-server-status" data-testid="auth-server-status"
          role={testing || health?.ok ? 'status' : 'alert'}>{testing ? '正在连接…' : health?.message}</span>}
      </div>
    </details>
    <p className="account-note">登录后会合并本机与云端的数据。主题和界面偏好由各设备单独保存。</p>
  </>
}

function Profile({ session, report }: { session: AuthSession; report: Report }) {
  const { status, busy, login, logout, changePassword, syncNow } = useAccount()
  const [changingPassword, setChangingPassword] = useState(false)
  const expired = status === 'expired'

  async function reauthenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = fieldValue(new FormData(event.currentTarget), 'account-reauth-password')
    const service: SyncService = session.provider === 'supabase'
      ? { provider: 'supabase', serverUrl: session.serverUrl, publishableKey: session.publishableKey! }
      : { provider: 'self-hosted', serverUrl: session.serverUrl }
    const result = await login({ ...service, account: session.user.account, password })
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
          <span>{session.provider === 'supabase' ? session.user.account : '@' + session.user.account}</span>
        </div>
        <span className="account-sync-badge" data-testid="account-sync-status" data-sync-status={status} role="status">
          {syncStatusLabel[status]}
        </span>
      </div>
      <div className="account-sync-detail">
        <div><Server aria-label="同步服务器" size={14} /><span>{session.provider === 'supabase'
          ? 'Supabase 云端 · ' + new URL(session.serverUrl).host : session.serverUrl}</span></div>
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
