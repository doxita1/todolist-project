import { getPlatformRuntime } from './platform/runtime'
import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  GitMerge,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Settings2,
  Star,
  Trash2,
} from 'lucide-react'
import { findDuplicatePendingIds, findStaleClosedIds, formatTemplateSchedule, getAllTagSummaries, normalizeTagInput, STALE_CLOSED_DAYS, TRASH_RETENTION_DAYS } from '../shared/domain'
import { DAY_MS, formatLocalDate, formatTimeShort, getTodayKey } from '../shared/date'
import { formatBackupFreshness, loadLastBackupAt, recordLastBackupAt } from '../shared/backupMeta'
import { buildTemplateHabitReport, type TemplateHabitState } from '../shared/insights'
import { buildFullArchiveMarkdown, buildTodosCsv, EXPORT_RANGE_LABELS, type ExportRange } from '../shared/export'
import { formatEstimateDuration, getWorkspaceStats } from '../shared/reports'
import { TimeBadge } from './TaskTime'
import { encodeQrMatrix, type QrMatrix } from '../shared/qr'
import type { MergeStats } from '../shared/merge'
import { SOUND_STYLES, type SoundStyle, type AppSettings, type DailyTemplate, type TemplatePatch, type TemplateSchedule } from '../shared/types'
import { chime } from './utils/sound'
import { copySyncCode, exportBackup, Modal, type Notify } from './Modal'
import { useStore } from './store'
import { densityOptions } from './density'
import { DEFAULT_QUICK_ADD_SHORTCUT, formatAcceleratorLabel, keyboardEventToAccelerator } from '../shared/shortcut'
import { useEventCallback } from './useEventCallback'
import { AccountPanel } from './AccountPanel'

const settingsTabs = [
  ['每日模板', 'templates'], ['标签管理', 'tags'], ['通用设置', 'general'],
  ['数据备份', 'backup'], ['回收站', 'trash'], ['账号同步', 'account'],
] as const

const soundLabels: Record<SoundStyle, string> = { auto: '随主题', soft: '清脆', crystal: '水晶', marimba: '木琴' }

function SchedulePicker({ value, onChange }: { value: TemplateSchedule; onChange: (next: TemplateSchedule) => void }) {
  return <div className="schedule-picker">
    <div className="schedule-options" role="group" aria-label="重复周期">
      {(['daily', 'weekdays', 'weekends', 'custom'] as const).map(kind => (
        <button type="button" key={kind} aria-pressed={value.kind === kind} data-testid={'template-schedule-' + kind}
          onClick={() => { if (value.kind !== kind) onChange(kind === 'custom' ? { kind, days: [1] } : { kind }) }}>
          {kind === 'custom' ? '自选' : formatTemplateSchedule({ kind })}
        </button>
      ))}
    </div>
    {value.kind === 'custom' && <div className="schedule-options weekdays" role="group" aria-label="重复日">
      {([1, 2, 3, 4, 5, 6, 7] as const).map(day => {
        const selected = value.days.includes(day)
        return <button type="button" key={day} aria-label={'星期' + '一二三四五六日'[day - 1]} aria-pressed={selected}
          data-testid={'template-weekday-' + day} onClick={() => {
            const days = selected ? value.days.filter(other => other !== day) : [...value.days, day].sort((left, right) => left - right)
            if (days.length) onChange({ kind: 'custom', days })
          }}>{'一二三四五六日'[day - 1]}</button>
      })}
    </div>}
  </div>
}

const habitLabels: Record<TemplateHabitState, string> = {
  done: '已完成', missed: '未完成', pending: '今日待打卡', off: '非计划日',
}

function TemplateHabitStrip({ template }: { template: DailyTemplate }) {
  const { data } = useStore()
  const today = getTodayKey()
  const report = useMemo(() => buildTemplateHabitReport(data, template, today), [data, template, today])
  return <div className="template-habit" data-testid={'template-habit-' + template.id}>
    <div className="habit-days" role="group" aria-label="近 14 天打卡记录">
      {report.days.map(({ date, state }) => {
        const label = date + ' · ' + habitLabels[state]
        return <span key={date} className="habit-dot" data-state={state} role="img" aria-label={label} title={label} />
      })}
    </div>
    <span>{report.scheduledCount ? `近 14 天 ${report.completedCount}/${report.scheduledCount} (${report.completionRate}%)` : '今日起开始记录'}</span>
    {report.currentStreak >= 2 && <span className="habit-streak">连续 {report.currentStreak} 次</span>}
  </div>
}

function TemplateRow({ template }: { template: DailyTemplate }) {
  const { change } = useStore()
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(template.title)
  const [schedule, setSchedule] = useState(template.schedule)
  const [time, setTime] = useState('')
  const [minutes, setMinutes] = useState('')
  const update = (patch: TemplatePatch) =>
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
          className="inline-form template-form"
          onSubmit={async (e) => {
            e.preventDefault()
            if (title.trim() && (await update({ title, schedule, dueTime: time || null, estimateMinutes: minutes ? Number(minutes) : null }))) setEditing(false)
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
          <SchedulePicker value={schedule} onChange={setSchedule} />
          <div className="template-timing">
            <input type="time" aria-label="模板计划时间" data-testid="template-edit-time" value={time} onChange={event => setTime(event.target.value)} />
            <input type="number" min="1" max="480" aria-label="模板预计分钟" data-testid="template-edit-estimate" placeholder="分钟" value={minutes} onChange={event => setMinutes(event.target.value)} />
          </div>
        </form>
      ) : (
        <div className="template-title">
          <strong>{template.title}</strong>
          <div className="badges">
            <span className="schedule-badge">{formatTemplateSchedule(template.schedule)}</span>
            {template.dueTime && <TimeBadge time={template.dueTime} />}
            {template.estimateMinutes && <span className="subbadge">~{formatEstimateDuration(template.estimateMinutes)}</span>}
            {template.tags.map((tag) => (
              <span key={tag} className="tag">
                #{tag}
              </span>
            ))}
          </div>
          <TemplateHabitStrip template={template} />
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
          setSchedule(template.schedule)
          setTime(template.dueTime ?? '')
          setMinutes(template.estimateMinutes?.toString() ?? '')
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

function mergeMessage(stats: MergeStats) {
  const changes: string[] = []
  for (const [added, updated, unit] of [
    [stats.addedTodos, stats.updatedTodos, '条待办'],
    [stats.addedTemplates, stats.updatedTemplates, '个模板'],
    [stats.addedSummaries, stats.updatedSummaries, '篇复盘'],
  ] as const) {
    if (added) changes.push(`新增 ${added} ${unit}`)
    if (updated) changes.push(`更新 ${updated} ${unit}`)
  }
  if (stats.changedTrash) changes.push(`更新 ${stats.changedTrash} 条回收站记录`)
  return changes.length ? '合并完成：' + changes.join('、') : '数据已是最新，无需合并'
}

function SyncQrCard({ matrix, kb, close }: { matrix: QrMatrix; kb: string; close: () => void }) {
  const extent = matrix.size + 8
  const pixels = extent * Math.floor(320 / extent)
  const path = useMemo(() => matrix.modules.map((row, y) =>
    row.map((dark, x) => dark ? `M${x} ${y}h1v1h-1z` : '').join('')).join(''), [matrix])
  return <figure className="sync-qr-card" data-testid="sync-qr-card">
    <svg data-testid="sync-qr-svg" role="img" aria-label="同步码二维码" shapeRendering="crispEdges"
      viewBox={`-4 -4 ${extent} ${extent}`} width={pixels} height={pixels}>
      <rect x={-4} y={-4} width={extent} height={extent} fill="#FFFFFF" />
      <path d={path} fill="#111827" />
    </svg>
    <figcaption>扫码获取同步码（版本 V{matrix.version} · {kb} KB），复制后在另一端「粘贴并智能合并」</figcaption>
    <button className="quiet-btn" onClick={close}>收起二维码</button>
  </figure>
}

function SyncCodeSection({ notify, onCopied }: { notify: Notify; onCopied: (at: string) => void }) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [qr, setQr] = useState<{ matrix: QrMatrix; kb: string }>()
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>()

  async function run(action: 'copy' | 'merge' | 'qr') {
    setBusy(true)
    try {
      if (action !== 'copy') setQr(undefined)
      if (action === 'qr') {
        const result = await getPlatformRuntime().generateSyncCode()
        if (!result.ok) return setFeedback({ message: result.error, error: true })
        const kb = (result.bytes / 1024).toFixed(1)
        const matrix = encodeQrMatrix(result.code)
        if (!matrix) return setFeedback({
          message: `当前数据同步码约 ${kb} KB，超出二维码容量，请直接使用「复制同步码」或「导出 JSON 备份」跨端合并。`,
          error: true,
        })
        setFeedback(undefined)
        setQr({ matrix, kb })
        return
      }
      let message: string
      if (action === 'copy') {
        const copied = await copySyncCode()
        if (!copied.ok) return setFeedback({ message: copied.message, error: true })
        onCopied(copied.backupAt)
        message = copied.message
      } else {
        const runtime = getPlatformRuntime()
        const raw = input.trim() || (await runtime.readClipboardText?.().catch(() => ''))?.trim()
        if (!raw) return setFeedback({ message: '请先粘贴同步码', error: true })
        const result = await runtime.mergeSyncCode(raw)
        if (!result.ok) return setFeedback({ message: result.error || '合并失败，请重试。', error: true })
        message = mergeMessage(result.stats)
        setInput('')
      }
      setFeedback({ message })
      notify(message)
    } catch {
      setFeedback({ message: '同步码操作失败，请重试。', error: true })
    } finally {
      setBusy(false)
    }
  }

  return <section className="sync-code-section">
    <h3>剪贴板同步码 · 免文件跨端互传</h3>
    <p>无需传文件：复制同步码发给另一台设备，粘贴后按最新修改智能合并。</p>
    <textarea aria-label="同步码" data-testid="sync-code-input" rows={2} spellCheck={false}
      placeholder="粘贴来自另一台设备的 DAYCLEAR1:... 同步码" value={input} disabled={busy}
      onChange={event => { setInput(event.target.value); setFeedback(undefined) }} />
    <div className="report-actions">
      <button className="primary" data-testid="sync-code-copy-btn" disabled={busy} onClick={() => run('copy')}>
        <Copy size={15} />复制同步码
      </button>
      <button className="quiet-btn" data-testid="sync-code-merge-btn" disabled={busy} onClick={() => run('merge')}>
        <GitMerge size={15} />粘贴并智能合并
      </button>
      <button className="quiet-btn" data-testid="sync-qr-btn" aria-expanded={!!qr} disabled={busy} onClick={() => run('qr')}>
        <QrCode size={15} />同步二维码
      </button>
    </div>
    {feedback && <p className="sync-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {qr && <SyncQrCard {...qr} close={() => setQr(undefined)} />}
  </section>
}

function TagManagerPanel({ notify }: { notify: Notify }) {
  const { data, change } = useStore()
  const tags = useMemo(() => getAllTagSummaries(data), [data])
  const [edit, setEdit] = useState<{ tag: string; mode: 'rename' | 'delete' }>()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const target = normalizeTagInput(draft)
  const merging = target !== edit?.tag && tags.some(row => row.tag === target)

  async function save() {
    if (!edit || busy) return
    const { tag, mode } = edit
    if (mode === 'rename' && (!target || target === tag)) return
    setBusy(true)
    try {
      if (mode === 'delete') {
        if (!await change({ type: 'tag-delete', tag })) return
        notify(`已移除标签 #${tag}`)
      } else if (target) {
        if (!await change({ type: 'tag-rename', oldTag: tag, newTag: target })) return
        notify(`已将 #${tag} ${merging ? '合并至' : '重命名为'} #${target}`)
      }
      setEdit(undefined)
    } finally {
      setBusy(false)
    }
  }

  return <section aria-label="标签管理">
    {tags.length ? <ul className="tag-manager-list">{tags.map(({ tag, todoCount, pendingCount, templateCount }) => {
      const mode = edit?.tag === tag ? edit.mode : undefined
      return <li key={tag}>
        <div className="tag-info">
          <span className="tag">#{tag}</span>
          <small>{todoCount} 条待办（{pendingCount} 未完成）{templateCount > 0 && ` · ${templateCount} 个模板`}</small>
        </div>
        {mode === 'rename' ? <form className="inline-form tag-rename-form" onSubmit={event => {
          event.preventDefault()
          void save()
        }}>
          <input autoFocus aria-label="重命名标签" data-testid="tag-rename-input" disabled={busy}
            value={draft} onChange={event => setDraft(event.target.value)} />
          <button className="primary" data-testid="tag-rename-save" disabled={busy || !target || target === tag}>保存</button>
          <button type="button" disabled={busy} onClick={() => setEdit(undefined)}>取消</button>
          {merging && <small role="status">将与已有标签 #{target} 合并</small>}
        </form> : mode === 'delete' ? <div className="tag-actions">
          <button className="tag-confirm" disabled={busy} data-testid="tag-delete-confirm" onClick={save}>确认移除</button>
          <button disabled={busy} onClick={() => setEdit(undefined)}>取消</button>
        </div> : <div className="tag-actions">
          <button disabled={busy} title={`重命名 #${tag}`} data-testid="tag-rename-btn" onClick={() => {
            setDraft(tag)
            setEdit({ tag, mode: 'rename' })
          }}><Pencil size={15} /></button>
          <button disabled={busy} title={`移除 #${tag}`} data-testid="tag-delete-btn"
            onClick={() => setEdit({ tag, mode: 'delete' })}><Trash2 size={15} /></button>
        </div>}
      </li>
    })}</ul> : <p className="empty">暂无标签，在待办中输入 #标签 即可自动归类。</p>}
  </section>
}

function TrashPanel() {
  const { data, change } = useStore()
  const entries = [...(data.trash ?? [])].sort((a, b) => Date.parse(b.deletedAt) - Date.parse(a.deletedAt))
  const now = Date.now()
  return <section className="trash-panel">
    <div className="section-head"><h3>最近删除</h3>
      {entries.length > 0 && <button className="quiet-btn" data-testid="trash-empty-btn"
        onClick={() => change({ type: 'trash-empty' })}><Trash2 size={14} />清空回收站</button>}
    </div>
    <p>已删除的待办会在此安全保留 30 天，可随时一键恢复。</p>
    {entries.length ? <ul className="recovery-list">{entries.map(({ item, deletedAt }) => {
      const deleted = new Date(deletedAt)
      const days = Math.max(0, Math.min(TRASH_RETENTION_DAYS, TRASH_RETENTION_DAYS - Math.floor((now - deleted.getTime()) / DAY_MS)))
      return <li key={item.id}>
        <div className="trash-info">
          <strong>{item.title}</strong>
          <div className="trash-meta"><span>{item.date ?? '待定池'}</span>
            {item.tags.map(tag => <span className="tag" key={tag}>#{tag}</span>)}
          </div>
          <div className="trash-meta"><time dateTime={deletedAt}>{formatLocalDate(deleted)} {formatTimeShort(deletedAt)} 删除</time>
            <span>剩余 {days} 天</span>
          </div>
        </div>
        <div className="recovery-actions">
          <button data-testid="trash-restore-btn" onClick={() => change({ type: 'trash-restore', id: item.id })}>恢复</button>
          <button data-testid="trash-delete-btn" onClick={() => change({ type: 'trash-delete', id: item.id })}>彻底删除</button>
        </div>
      </li>
    })}</ul> : <div className="empty">回收站干干净净，没有最近删除的待办。</div>}
  </section>
}

function WorkspaceStats({ lastBackupAt }: { lastBackupAt: string | null }) {
  const { data } = useStore()
  const stats = useMemo(() => getWorkspaceStats(data), [data])
  return <div className="workspace-stats" data-testid="settings-data-stats">
    <div className="backup-overview-head">
      <strong>本地数据概览</strong>
      <span className="pill" data-testid="backup-freshness" role="status">{formatBackupFreshness(lastBackupAt)}</span>
    </div>
    <span>共 {stats.totalTodos} 条待办（已完成 {stats.completedTodos}） · {stats.summaryCount} 篇复盘 · {stats.templateCount} 个模板 · {(stats.estimatedBytes / 1024).toFixed(1)} KB</span>
  </div>
}

function WorkspaceHygiene({ notify }: { notify: Notify }) {
  const { data, change, saving } = useStore()
  const todayKey = getTodayKey()
  const duplicateIds = useMemo(() => findDuplicatePendingIds(data), [data])
  const staleIds = useMemo(() => findStaleClosedIds(data, todayKey), [data, todayKey])
  return <div className="workspace-hygiene" data-testid="workspace-hygiene">
    <h4>数据整理</h4>
    {!duplicateIds.length && !staleIds.length && <span>数据整洁，暂无重复待办或 {STALE_CLOSED_DAYS} 天前已顺延/放弃记录</span>}
    {!!duplicateIds.length && <button className="quiet-btn" data-testid="hygiene-dedupe-btn" disabled={saving}
      onClick={async () => {
        if (await change({ type: 'cleanup-duplicates' })) notify(`已将 ${duplicateIds.length} 项重复待办移入回收站（可撤回）`)
      }}>整理重复待办（{duplicateIds.length}）</button>}
    {!!staleIds.length && <button className="quiet-btn" data-testid="hygiene-stale-btn" disabled={saving}
      onClick={async () => {
        if (await change({ type: 'cleanup-stale-closed', todayKey })) notify(`已将 ${staleIds.length} 项历史顺延/放弃记录移入回收站（可撤回）`)
      }}>清理 {STALE_CLOSED_DAYS} 天前顺延/放弃（{staleIds.length}）</button>}
  </div>
}

export default function TemplatesAndSettingsModal({ initialTab, close, notify }: { initialTab: string; close: () => void; notify: Notify }) {
  const { data, change } = useStore()
  const { settings } = data
  const [tab, setTab] = useState(initialTab)
  const [exportRange, setExportRange] = useState<ExportRange>('all')
  const [lastBackupAt, setLastBackupAt] = useState(() => loadLastBackupAt())
  const archiveLabel = exportRange === 'all' ? '全量' : EXPORT_RANGE_LABELS[exportRange]
  const [mergeStatus, setMergeStatus] = useState('')
  const [text, setText] = useState('')
  const [schedule, setSchedule] = useState<TemplateSchedule>({ kind: 'daily' })
  const [shortcut, setShortcut] = useState(settings.globalQuickAddShortcut)
  const [recording, setRecording] = useState(false)
  const [showKeyHint, setShowKeyHint] = useState(false)
  const desktop = getPlatformRuntime().platform === 'desktop'
  const { openDataDir } = getPlatformRuntime()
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
  const saveShortcut = useEventCallback(async (combo: string) => {
    setRecording(false)
    setShortcut(combo)
    if (await prefs({ globalQuickAddShortcut: combo })) {
      const status = await getPlatformRuntime().getDataInfo()
      setInfo(status)
      notify(status.shortcutRegistered ? '快捷键已注册' : '快捷键未注册，请检查按键组合或占用情况')
    }
  })
  useEffect(() => {
    if (!recording) return
    function capture(event: KeyboardEvent) {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') return setRecording(false)
      const combo = keyboardEventToAccelerator(event)
      if (combo) void saveShortcut(combo)
      else setShowKeyHint(true)
    }
    window.addEventListener('keydown', capture, true)
    return () => window.removeEventListener('keydown', capture, true)
  }, [recording, saveShortcut])
  async function exportWorkspace(format: 'csv' | 'md') {
    const api = getPlatformRuntime()
    const today = getTodayKey()
    const suffix = exportRange === 'all' ? '' : '-' + archiveLabel.replaceAll(' ', '')
    try {
      const result = format === 'csv'
        ? await api.exportCsv(`日清待办${suffix}-${today}.csv`, buildTodosCsv(data, { range: exportRange, todayKey: today }))
        : await api.exportMarkdown(`日清归档${suffix}-${today}.md`, buildFullArchiveMarkdown(data, today, exportRange))
      if (result.ok) {
        setLastBackupAt(recordLastBackupAt())
        notify(format === 'csv' ? '已导出 CSV 表格' : `已导出${archiveLabel} Markdown 归档`)
      } else if (!result.canceled) notify(result.error || '导出失败，请重试')
    } catch {
      notify('导出失败，请重试')
    }
  }
  async function restoreBackup() {
    const result = await getPlatformRuntime().importJson()
    if (result.ok) {
      setMergeStatus('')
      notify('已从备份恢复')
    }
    else if (!result.canceled) notify(result.error || '操作失败，请重试')
  }
  async function mergeBackup() {
    const result = await getPlatformRuntime().mergeImportJson()
    if (result.ok) {
      const message = mergeMessage(result.stats)
      setMergeStatus(message)
      notify(message)
    } else if (!result.canceled) {
      setMergeStatus('')
      notify(result.error || '操作失败，请重试')
    }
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
        {settingsTabs.map(([name, id]) => (
          <button key={name} aria-pressed={tab === name} onClick={() => { setRecording(false); setTab(name) }}
            data-testid={'settings-tab-' + id}>
            {name}
            {name === '回收站' && !!data.trash?.length && <small className="trash-count">{data.trash.length}</small>}
          </button>
        ))}
      </div>
      <div className="sheet-body settings-content">
        {tab === '账号同步' && <AccountPanel />}
        {tab === '回收站' && <TrashPanel />}
        {tab === '标签管理' && <TagManagerPanel notify={notify} />}
        {tab === '每日模板' && (
          <section>
            <h3>每日固定待办模板 {!!data.templates.length && <small className="template-counter" data-testid="template-enabled-count">已启用 {data.templates.filter(template => template.enabled).length}/{data.templates.length}</small>}</h3>
            <form
              className="inline-form add-template template-form"
              onSubmit={async (e) => {
                e.preventDefault()
                const raw = text
                if (raw.trim() && (await change({ type: 'template-add', rawTitle: raw, schedule }))) {
                  setText((last) => (last === raw ? '' : last))
                  setSchedule(last => last === schedule ? { kind: 'daily' } : last)
                }
              }}
            >
              <input
                aria-label="添加每日模板"
                data-testid="template-add-input"
                placeholder="添加周期待办，支持 09:00、~30m、#标签 和 !"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              <button className="primary" data-testid="template-add-btn" disabled={!text.trim()}>
                <Plus size={14} />
                添加
              </button>
              <SchedulePicker value={schedule} onChange={setSchedule} />
            </form>
            {data.templates.map((template) => (
              <TemplateRow key={template.id} template={template} />
            ))}
            {!data.templates.length && <p className="empty">添加一个模板，按所选周期自动生成待办。</p>}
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
                ['dark', '深岩暗色'], ['miku', 'Miku 二次元'], ['miku-dark', 'Miku 夜场'],
              ] as const).map(([value, label]) => (
                <label key={value} className="theme-option">
                  <input type="radio" name="theme" value={value} checked={settings.theme === value}
                    onChange={() => prefs({ theme: value })} />
                  <span className={'theme-preview preview-' + value} aria-hidden="true"><i /></span>
                  <span>{label}</span>
                </label>
              ))}
            </fieldset>
            <div className="preference">
              <span id="density-label">界面密度</span>
              <div role="group" aria-labelledby="density-label" className="density-options">
                {densityOptions.map(([density, label]) => (
                  <button key={density} aria-pressed={settings.density === density}
                    data-testid={'density-' + density} onClick={() => prefs({ density })}>{label}</button>
                ))}
              </div>
            </div>
            <div className="preference">
              <span id="font-scale-label">字号大小</span>
              <div role="group" aria-labelledby="font-scale-label" className="density-options">
                {([['small', '小'], ['normal', '标准'], ['large', '大']] as const).map(([fontScale, label]) => (
                  <button key={fontScale} aria-pressed={settings.fontScale === fontScale}
                    data-testid={'font-scale-' + fontScale} onClick={() => prefs({ fontScale })}>{label}</button>
                ))}
              </div>
            </div>
            {(
              [
                ['minimizeToTray', '关闭窗口最小化到托盘'],
                ['launchAtStartup', '开机自动启动'],
                ['reducedMotion', '减弱界面动效'],
                ['completionSound', '勾选完成轻提示音'],
              ] as const
            ).filter(([key]) => desktop || key === 'reducedMotion' || key === 'completionSound').map(([key, label]) => (
              <div className="preference" key={key}>
                <span>{label}</span>
                <button
                  className="switch"
                  role="switch"
                  aria-label={label}
                  aria-checked={settings[key]}
                  data-testid={key === 'reducedMotion' ? 'setting-reduced-motion' : undefined}
                  onClick={() => prefs({ [key]: !settings[key] })}
                >
                  <i />
                </button>
              </div>
            ))}
            {settings.completionSound && <div className="sound-picker" role="group" aria-label="提示音风格" data-testid="sound-style-picker">
              {SOUND_STYLES.map(style => <button key={style} data-testid={'sound-style-' + style}
                aria-pressed={settings.soundStyle === style} onClick={() => prefs({ soundStyle: style })}>{soundLabels[style]}</button>)}
              <button className="sound-preview" data-testid="sound-preview-btn" onClick={() => chime(settings.theme, settings.soundStyle)}>试听</button>
            </div>}
            {desktop && <><div className="section-head">
              <label htmlFor="shortcut">全局快记快捷键</label>
              <span className={'pill ' + (info?.shortcutRegistered ? 'reviewed' : '')}>
                {info ? (info.shortcutRegistered ? '已注册' : '未注册') : '读取中…'}
              </span>
            </div>
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault()
                void saveShortcut(shortcut.trim())
              }}
            >
              <input id="shortcut" value={shortcut} title={formatAcceleratorLabel(shortcut)} onChange={(e) => setShortcut(e.target.value)} />
              <button className="quiet-btn">应用</button>
              <button type="button" className="quiet-btn shortcut-record" data-testid="shortcut-record-btn"
                aria-pressed={recording} onClick={() => { setRecording(!recording); setShowKeyHint(false) }}>
                {recording ? '按下组合键…' : '按键录制'}
              </button>
            </form>
            {shortcut.trim() !== DEFAULT_QUICK_ADD_SHORTCUT &&
              <button type="button" className="shortcut-reset" data-testid="shortcut-reset-btn"
                onClick={() => saveShortcut(DEFAULT_QUICK_ADD_SHORTCUT)}>恢复默认</button>}
            {recording && showKeyHint && <p role="status">请配合 Ctrl / Alt 组合键，或按 Esc 取消</p>}
            </>}
          </section>
        )}
        {tab === '数据备份' && (
          <>
          <SyncCodeSection notify={notify} onCopied={setLastBackupAt} />
          <section>
            <h3>本地数据与备份</h3>
            <p>纯本地原子 JSON 存储，自动维护 .bak 备份</p>
            <div className="data-path">
              <FolderOpen size={16} />
              <code>{info?.dataDir}</code>
              {desktop && openDataDir && <button className="quiet-btn" data-testid="settings-open-data-dir"
                onClick={async () => {
                  try {
                    const result = await openDataDir()
                    if (!result.ok) notify(result.error || '无法打开数据目录')
                  } catch {
                    notify('无法打开数据目录')
                  }
                }}>打开目录</button>}
            </div>
            <WorkspaceStats lastBackupAt={lastBackupAt} />
            <WorkspaceHygiene notify={notify} />
            <button className="primary" data-testid="settings-merge-json-btn"
              aria-describedby="merge-help" onClick={mergeBackup}>
              <GitMerge size={15} />智能合并导入（跨端同步）
            </button>
            <p id="merge-help">保留本机与备份双端新增内容，按最新修改自动合并，不覆盖本机设备偏好。</p>
            <div className="report-actions">
              <button
                className="quiet-btn"
                data-testid="settings-export-json-btn"
                onClick={async () => {
                  const at = await exportBackup(notify)
                  if (at) setLastBackupAt(at)
                }}
              >
                <Download size={14} />
                导出 JSON 备份
              </button>
              <button
                className="quiet-btn"
                data-testid="settings-import-json-btn"
                onClick={restoreBackup}
              >
                <RefreshCw size={14} />完全覆盖恢复
              </button>
            </div>
            {mergeStatus && <p className="merge-status" data-testid="settings-merge-status">
              <Check size={15} />{mergeStatus}
            </p>}
          </section>
          <section className="workspace-exports">
            <h3>表格与文档导出</h3>
            <div className="density-options export-range" role="group" aria-label="导出时间范围">
              {(['all', '7d', '30d', 'month'] as const).map(range => (
                <button key={range} aria-pressed={exportRange === range} data-testid={'export-range-' + range}
                  onClick={() => setExportRange(range)}>{EXPORT_RANGE_LABELS[range]}</button>
              ))}
            </div>
            <div className="report-actions">
              <button className="quiet-btn" data-testid="settings-export-csv-btn" onClick={() => exportWorkspace('csv')}>
                <Download size={14} />导出 CSV 表格
              </button>
              <button className="quiet-btn" data-testid="settings-export-archive-md-btn" onClick={() => exportWorkspace('md')}>
                <Download size={14} />导出{archiveLabel}归档 (.md)
              </button>
            </div>
          </section>
          </>
        )}
      </div>
    </Modal>
  )
}
