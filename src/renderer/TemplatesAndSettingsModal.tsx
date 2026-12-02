import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useState } from 'react'
import {
  Check,
  Download,
  FolderOpen,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Star,
  Trash2,
} from 'lucide-react'
import type { AppSettings, DailyTemplate } from '../shared/types'
import { Modal, type Notify } from './Modal'
import { useStore } from './store'

function TemplateRow({ template }: { template: DailyTemplate }) {
  const { change } = useStore()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(template.title)
  const update = (patch: Partial<Pick<DailyTemplate, 'title' | 'enabled' | 'priority' | 'tags'>>) =>
    change({ type: 'template-update', id: template.id, patch })
  return (
    <div className="template-row">
      <button
        className="switch"
        role="switch"
        aria-checked={template.enabled}
        aria-label={'启用 ' + template.title}
        onClick={() => update({ enabled: !template.enabled })}
      >
        <i />
      </button>
      {editing ? (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault()
            if (title.trim() && (await update({ title }))) setEditing(false)
          }}
        >
          <input
            autoFocus
            aria-label="模板标题"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button aria-label="保存模板">
            <Check size={14} />
          </button>
          <button type="button" onClick={() => setEditing(false)}>
            取消
          </button>
        </form>
      ) : (
        <div className="template-title">
          <strong>{template.title}</strong>
          <div className="badges">
            {template.tags.map((tag) => (
              <span key={tag} className="tag">
                #{tag}
              </span>
            ))}
          </div>
        </div>
      )}
      <button
        title="重要模板"
        aria-pressed={template.priority === 'high'}
        onClick={() => update({ priority: template.priority === 'high' ? 'normal' : 'high' })}
      >
        <Star size={14} />
      </button>
      <button
        title="重命名模板"
        onClick={() => {
          setTitle(template.title)
          setEditing(true)
        }}
      >
        <Pencil size={14} />
      </button>
      <button title="删除模板" onClick={() => change({ type: 'template-delete', id: template.id })}>
        <Trash2 size={14} />
      </button>
    </div>
  )
}

export function TemplatesAndSettingsModal({ close, notify }: { close: () => void; notify: Notify }) {
  const { data, change } = useStore()
  const { settings } = data
  const [tab, setTab] = useState('每日模板')
  const [text, setText] = useState('')
  const [shortcut, setShortcut] = useState(settings.globalQuickAddShortcut)
  const desktop = getPlatformRuntime().platform === 'desktop'
  const [info, setInfo] = useState<{ dataDir: string; shortcutRegistered: boolean }>()
  useEffect(() => {
    let mounted = true
    getPlatformRuntime().getDataInfo().then((value) => {
      if (mounted) setInfo(value)
    })
    setShortcut(settings.globalQuickAddShortcut)
    return () => {
      mounted = false
    }
  }, [settings.globalQuickAddShortcut])
  const prefs = (patch: Partial<AppSettings>) => change({ type: 'settings', patch })
  async function backup(restore: boolean) {
    const result = restore ? await getPlatformRuntime().importJson() : await getPlatformRuntime().exportJson()
    if (result.ok) notify(restore ? '已从备份恢复' : '已导出 JSON 备份')
    else if (!result.canceled) notify(result.error || '操作失败，请重试')
  }
  return (
    <Modal name="settings-modal" label="设置" close={close}>
      <header className="sheet-head">
        <div className="eyebrow kicker">
          <Settings2 size={14} />
          工作台
        </div>
        <h2>设置</h2>
      </header>
      <div className="settings-tabs">
        {['每日模板', '通用设置', '数据备份'].map((name) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <div className="sheet-body settings-content">
        {tab === '每日模板' && (
          <section>
            <h3>每日固定待办模板</h3>
            <form
              className="inline-form add-template"
              onSubmit={async (e) => {
                e.preventDefault()
                const raw = text
                if (raw.trim() && (await change({ type: 'template-add', rawTitle: raw })))
                  setText((last) => (last === raw ? '' : last))
              }}
            >
              <input
                aria-label="添加每日模板"
                data-testid="template-add-input"
                placeholder="添加每天要做的事，支持 #标签 和 !"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button className="primary" data-testid="template-add-btn" disabled={!text.trim()}>
                <Plus size={14} />
                添加
              </button>
            </form>
            {data.templates.map((template) => (
              <TemplateRow key={template.id} template={template} />
            ))}
            {!data.templates.length && <p className="empty">添加一个模板，每天自动生成待办。</p>}
            <button
              className="quiet-btn sync"
              data-testid="template-sync-today-btn"
              onClick={async () => {
                if (await change({ type: 'materialize-today' })) notify('每日模板已同步至今天')
              }}
            >
              <RefreshCw size={14} />
              立即同步至今天
            </button>
          </section>
        )}
        {tab === '通用设置' && (
          <section>
            <h3>{desktop ? '桌面端偏好' : '外观与反馈'}</h3>
            <fieldset className="theme-options">
              <legend>主题外观</legend>
              {([
                ['system', '跟随系统'], ['light', '暖纸浅色'],
                ['dark', '深岩暗色'], ['miku', 'Miku 二次元'],
              ] as const).map(([value, label]) => (
                <label key={value} className="theme-option">
                  <input type="radio" name="theme" value={value} checked={settings.theme === value}
                    onChange={() => prefs({ theme: value })} />
                  <span className={'theme-preview preview-' + value} aria-hidden="true"><i /></span>
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            {(
              [
                ['minimizeToTray', '关闭窗口最小化到托盘'],
                ['completionSound', '勾选完成轻提示音'],
              ] as const
            ).filter(([key]) => desktop || key !== 'minimizeToTray').map(([key, label]) => (
              <div className="preference" key={key}>
                <span>{label}</span>
                <button
                  className="switch"
                  role="switch"
                  aria-label={label}
                  aria-checked={settings[key]}
                  onClick={() => prefs({ [key]: !settings[key] })}
                >
                  <i />
                </button>
              </div>
            ))}
            {desktop && <><div className="section-head">
              <label htmlFor="shortcut">全局快记快捷键</label>
              <span className={'pill ' + (info?.shortcutRegistered ? 'reviewed' : '')}>
                {info ? (info.shortcutRegistered ? '已注册' : '未注册') : '读取中…'}
              </span>
            </div>
            <form
              className="inline-form"
              onSubmit={async (e) => {
                e.preventDefault()
                if (await prefs({ globalQuickAddShortcut: shortcut.trim() })) {
                  const status = await getPlatformRuntime().getDataInfo()
                  setInfo(status)
                  notify(
                    status.shortcutRegistered ? '快捷键已注册' : '快捷键未注册，请检查按键组合或占用情况',
                  )
                }
              }}
            >
              <input id="shortcut" value={shortcut} onChange={(e) => setShortcut(e.target.value)} />
              <button className="quiet-btn">应用</button>
            </form></>}
          </section>
        )}
        {tab === '数据备份' && (
          <section>
            <h3>本地数据与备份</h3>
            <p>纯本地原子 JSON 存储，自动维护 .bak 备份</p>
            <div className="data-path">
              <FolderOpen size={16} />
              <code>{info?.dataDir}</code>
            </div>
            <div className="report-actions">
              <button
                className="quiet-btn"
                data-testid="settings-export-json-btn"
                onClick={() => backup(false)}
              >
                <Download size={14} />
                导出 JSON 备份
              </button>
              <button
                className="quiet-btn"
                data-testid="settings-import-json-btn"
                onClick={() => backup(true)}
              >
                <RefreshCw size={14} />从 JSON 备份恢复
              </button>
            </div>
          </section>
        )}
      </div>
    </Modal>
  )
}
