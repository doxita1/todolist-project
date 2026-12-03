import { describe, expect, it } from 'vitest'
import { buildFullArchiveMarkdown, buildTodosCsv } from '../../src/shared/export'
import { buildDailyMarkdownReport, buildDayChecklistMarkdown, formatCalendarDayTooltip, formatSingleTodoMarkdown, getMonthCalendarIndicators } from '../../src/shared/reports'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

const today = '2026-12-03'

it('copies one task with a title-first checklist, metadata, subtasks and quoted notes', () => {
  const [todo] = validateAndNormalizeAppData({ todos: [{ title: '排练灯光' }] }).todos
  expect(formatSingleTodoMarkdown({ ...todo, note: ' \n ' })).toBe('- [ ] 排练灯光')
  expect(formatSingleTodoMarkdown({ ...todo, status: 'completed', dueTime: '09:30', estimateMinutes: 25,
    priority: 'high', tags: ['舞美', '灯光'], note: ' 第一行\r\n\r\n第二行 ', subtasks: [
      { id: 'first', title: '调光', completed: true }, { id: 'second', title: '走台', completed: false },
    ] })).toBe('- [x] 排练灯光 09:30 ~25分 ★ #舞美 #灯光\n  - [x] 调光\n  - [ ] 走台\n  > 第一行\n  > \n  > 第二行')
})

it('describes empty, cleared, partial, archived and reviewed calendar days', () => {
  const empty = getMonthCalendarIndicators(validateAndNormalizeAppData({}), 2026, 12)[today]
  expect(formatCalendarDayTooltip(today)).toBe(today + ' · 暂无安排')
  for (const [total, completed, pending, hasSummary, suffix] of [
    [0, 0, 0, false, '暂无安排'], [0, 0, 0, true, '已写复盘'], [1, 1, 0, false, '已日清 1/1'],
    [2, 2, 0, true, '已日清 2/2 · 已写复盘'], [3, 1, 2, false, '已完成 1/3（待 2）'],
    [3, 1, 2, true, '已完成 1/3（待 2） · 已写复盘'], [1, 0, 0, false, '已完成 0/1'],
  ] as const) expect(formatCalendarDayTooltip(today, { ...empty, total, completed, pending, hasSummary })).toBe(today + ' · ' + suffix)
})
const archiveDates = ['2026-11-03', '2026-11-04', '2026-11-26', '2026-11-27', today, '2026-12-31', '2027-01-01']

it.each([
  ['all', '全量', archiveDates],
  ['7d', '近 7 天', ['2026-11-27', today]],
  ['30d', '近 30 天', ['2026-11-04', '2026-11-26', '2026-11-27', today]],
  ['month', '本月', [today, '2026-12-31']],
] as const)('scopes %s CSV rows, archive entries and counters to the same dates', (range, label, dates) => {
  const data = validateAndNormalizeAppData({
    todos: [
      ...archiveDates.map(date => ({ title: 'Task ' + date, date, status: 'completed', focusSeconds: 60 })),
      { title: 'Inbox idea', focusSeconds: 120 },
    ],
    summaries: Object.fromEntries(archiveDates.map(date => [date, { reflection: 'Review ' + date, reviewedAt: date + 'T12:00:00Z' }])),
  })
  const csv = buildTodosCsv(data, { todayKey: today, range })
  const md = buildFullArchiveMarkdown(data, today, range)
  const allowed = new Set<string>(dates)
  for (const date of archiveDates) {
    expect(csv.includes('Task ' + date)).toBe(allowed.has(date))
    expect(md.includes('Task ' + date)).toBe(allowed.has(date))
    expect(md.includes('Review ' + date)).toBe(allowed.has(date))
  }
  const inbox = range === 'all'
  expect(csv.includes('Inbox idea')).toBe(inbox)
  expect(md.includes('## 待定池')).toBe(inbox)
  expect(md.split('\n')[0]).toBe(`# 日清 · ${label}复盘与待办归档`)
  expect(md).toContain(`待办 ${dates.length + Number(inbox)} 项 · 已完成 ${dates.length} 项 · 已复盘 ${dates.length} 天 · 总专注 ${dates.length + (inbox ? 2 : 0)}分钟`)
})

it.each([undefined, '', ' \n ', '取件码 4816\nhttps://example.com/spec'])(
  'includes a daily and archive scratchpad section only for written notes (%j)', note => {
    const data = validateAndNormalizeAppData({ summaries: { [today]: {} } })
    data.summaries[today].note = note
    for (const [heading, markdown] of [
      ['## 今日便签', buildDailyMarkdownReport(data, today)], ['### 今日便签', buildFullArchiveMarkdown(data, today)],
    ]) {
      if (note?.trim()) expect(markdown).toContain(heading + '\n\n' + note)
      else expect(markdown).not.toContain('今日便签')
    }
  })
const header = '日期,分类,标题,状态,优先级,标签,专注分钟,顺延次数,完成时间,子任务进度,备注,预计分钟,重复,计划时间'
function workspace() {
  return validateAndNormalizeAppData({
    todos: [
      { title: '稍后再读', order: 2, tags: ['书单'], focusSeconds: 600, note: '留到周末', estimateMinutes: 90, recurrence: 'weekly' },
      { title: '移到明天', date: today, status: 'carried_over', carriedToDate: '2026-12-04', carryOverCount: 1 },
      { title: '草稿', date: '2026-12-01', order: 1, status: 'dropped', dropReason: '已有新版' },
      { title: '读完,"序章"', date: '2026-12-01', order: 0, status: 'completed', tags: ['阅读', '笔记'],
        priority: 'high', focusSeconds: 91, completedAt: '2026-12-01T08:30:00.000Z', note: '第一行\n第二行',
        subtasks: [{ title: '摘录', completed: true }, { title: '回顾' }] },
      { title: '先取书', order: 0, priority: 'high', subtasks: [{ title: '带上借阅证' }] },
    ],
    summaries: {
      '2026-12-02': { reflection: '只写复盘的一天' },
      '2026-12-01': { reviewedAt: '2026-12-01T10:00:00Z', mood: 'fulfilled', reflection: '记下了两段话', nextDayFocus: '读第二章' },
    },
  })
}

describe('todo CSV', () => {
  it('writes BOM-prefixed RFC 4180 records in calendar and manual order, then Inbox order', () => {
    const data = workspace()
    const original = structuredClone(data)
    expect(buildTodosCsv(data)).toBe('\uFEFF' + [
      header,
      '2026-12-01,日程,"读完,""序章""",已完成,重要,阅读 笔记,1.5,0,2026-12-01T08:30:00.000Z,1/2,"第一行\n第二行",,,',
      '2026-12-01,日程,草稿,已放弃,普通,,,0,,,,,,',
      '2026-12-03,日程,移到明天,已顺延,普通,,,1,,,,,,',
      ',待定池,先取书,待完成,重要,,,0,,0/1,,,,',
      ',待定池,稍后再读,待完成,普通,书单,10,0,,,留到周末,90,每周,',
      '',
    ].join('\r\n'))
    expect(data).toEqual(original)
    expect(buildTodosCsv(validateAndNormalizeAppData({}))).toBe('\uFEFF' + header + '\r\n')
  })

  it.each([
    ['=SUM(1,2)', `"'=SUM(1,2)"`], ['+cmd', "'+cmd"], ['-1', "'-1"], ['@foo', "'@foo"],
    ['\tcmd', "'\tcmd"], ['\rcmd', `"'\rcmd"`],
  ])('neutralizes a leading formula marker before escaping the cell', (text, encoded) => {
    const data = validateAndNormalizeAppData({ todos: [{ title: '例' }] })
    Object.assign(data.todos[0], { title: text, note: text, tags: [text] })
    expect(buildTodosCsv(data)).toContain(`,待定池,${encoded},待完成,普通,${encoded},,0,,,${encoded},,,\r\n`)
  })
})

it('exports scheduled times in the CSV column and both Markdown checklists', () => {
  const data = validateAndNormalizeAppData({ todos: [
    { date: today, title: '项目评审', dueTime: '14:30' }, { date: today, title: '整理笔记' },
  ] })
  expect(buildTodosCsv(data).split('\r\n')[1].split(',').at(-1)).toBe('14:30')
  for (const text of [buildDayChecklistMarkdown(data, today), buildFullArchiveMarkdown(data, today)]) {
    expect(text).toContain('- [ ] 14:30 项目评审\n- [ ] 整理笔记')
  }
})

describe('full workspace Markdown archive', () => {
  it('includes Inbox, nested notes, subtasks and every dated task or reflection', () => {
    const data = workspace()
    const before = structuredClone(data)
    const md = buildFullArchiveMarkdown(data, today)
    expect(md.split('\n').filter(line => line.startsWith('## '))).toEqual([
      '## 待定池', '## 2026-12-03（周四）', '## 2026-12-02（周三）', '## 2026-12-01（周二）',
    ])
    for (const part of [
      '# 日清 · 全量复盘与待办归档', '导出日期 2026-12-03 · 待办 5 项 · 已完成 1 项 · 已复盘 1 天 · 总专注 11分钟',
      '- [ ] ★ 先取书\n  - [ ] 带上借阅证\n- [ ] 稍后再读 #书单 ~90分 · 每周\n  > 留到周末',
      '完成率 50%（1/2） · 今日状态：充实 · 专注时长：1分钟',
      '- [x] ★ 读完,"序章" #阅读 #笔记\n  - [x] 摘录\n  - [ ] 回顾\n  > 第一行\n  > 第二行',
      '草稿（已放弃：已有新版）', '移到明天（已顺延至 2026-12-04）',
      '### 今日复盘\n\n只写复盘的一天', '### 今日复盘\n\n记下了两段话', '### 明日重点\n\n读第二章',
    ]) expect(md).toContain(part)
    expect(data).toEqual(before)
  })

  it('omits empty Inbox and unrecorded focus time', () => {
    const md = buildFullArchiveMarkdown(validateAndNormalizeAppData({}), today)
    expect(md).toContain('待办 0 项 · 已完成 0 项 · 已复盘 0 天')
    expect(md).not.toMatch(/## |专注/)
  })
})
