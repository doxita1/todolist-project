import { describe, expect, it } from 'vitest'
import { quickDateCases, invalidOffsets } from './quick-date-cases'
import { matchesHistoryDayQuery, matchesTodoQuery, parseSearchDateJump, searchAll } from '../../src/shared/reports'
import { validateAndNormalizeAppData } from '../../src/shared/validation'

const today = '2026-12-03' // Thursday

it.each(quickDateCases)('offers an exact jump for %s from %s', (token, reference, date) => {
  expect(parseSearchDateJump(token, reference)).toEqual({ date, label: token + ' · ' + date.slice(5) })
})

it.each(invalidOffsets)('rejects invalid jump %s', token => {
  expect(parseSearchDateJump(token, today)).toBeNull()
})

describe('global search', () => {
  it('returns a scratchpad snippet around the matched code or URL', () => {
    const note = '资料整理\n'.repeat(40) + '取件码 4816 https://example.com/spec'
    const records = validateAndNormalizeAppData({ summaries: { [today]: { note } } })
    for (const term of ['4816', 'example.com/spec']) {
      expect(searchAll(records, term)).toMatchObject([{ id: today, type: 'summary', matchedDayNote: true, snippet: expect.stringContaining(term) }])
    }
  })
  const data = validateAndNormalizeAppData({
    todos: [
      { id: 'review', date: today, title: '接口评审', priority: 'high', tags: ['架构'],
        subtasks: [{ title: 'Review API' }], note: '核对缓存' },
      { id: 'other', date: today, title: '接口评审', tags: ['运营'], note: '核对缓存' },
    ],
    summaries: { [today]: { reflection: '复盘接口设计', nextDayFocus: '缓存验证', mood: 'fulfilled' } },
  })
  it('matches empty or conjunctive list queries across task fields', () => {
    const todo = { ...data.todos[0], dueTime: '09:00' }
    for (const query of ['', '  ', '架构', 'API #架构 缓存 评审 09:00']) expect(matchesTodoQuery(todo, query)).toBe(true)
    expect(matchesTodoQuery(todo, '评审 missing')).toBe(false)
  })
  it('matches all history tokens across a review and its tasks', () => {
    const summary = { ...data.summaries[today], note: '取件码 4816' }
    expect(matchesHistoryDayQuery([], undefined, '  ')).toBe(true)
    for (const query of ['复盘接口', '缓存验证', '4816', '充实', '接口评审', '架构', '#架构', 'rEvIeW',
      '复盘接口 #运营 api 核对缓存']) expect(matchesHistoryDayQuery(data.todos, summary, query)).toBe(true)
    expect(matchesHistoryDayQuery(data.todos, summary, '接口 missing')).toBe(false)
  })
  it('requires every token, across fields and in any order', () => {
    const hits = searchAll(data, ' #架构  缓存\tApi 评审 12-03 ')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ id: 'review', status: 'pending', priority: 'high', snippet: expect.stringContaining('#架构') })
    expect(searchAll(data, '架构 review').map(hit => hit.id)).toEqual(['review'])
    expect(searchAll(data, '运营 API')).toEqual([])
    expect(searchAll(data, '   ')).toEqual([])
  })
  it('searches the stored review fields, including date and localized mood', () => {
    expect(searchAll(data, '充实 复盘')).toMatchObject([{ id: today, type: 'summary', snippet: expect.stringContaining('充实') }])
    expect(searchAll(data, '12-03 缓存验证 接口')).toHaveLength(1)
    expect(searchAll(data, '疲惫 复盘')).toEqual([])
    expect(searchAll(data, 'fulfilled')).toEqual([])
  })
  it('orders by pending, exact/title evidence, priority, then date', () => {
    const records = validateAndNormalizeAppData({ todos: [
      { id: 'done', title: 'api', date: today, status: 'completed', priority: 'high' },
      { id: 'note', title: '文档', note: 'API', date: today, priority: 'high' },
      { id: 'older', title: 'API review', date: '2026-12-01' },
      { id: 'inbox', title: 'API review' },
      { id: 'newer', title: 'API review', date: today },
      { id: 'high', title: 'API review', priority: 'high', date: '2026-11-30' },
      { id: 'exact', title: 'API', date: '2026-11-28' },
    ] })
    expect(searchAll(records, 'api').map(hit => hit.id)).toEqual(['exact', 'high', 'newer', 'older', 'inbox', 'note', 'done'])
  })
})

describe('standalone date jumps', () => {
  it.each([
    [' 昨天 ', '2026-12-02', '昨天 · 12-02'], ['昨日', '2026-12-02', '昨天 · 12-02'],
    ['前天', '2026-12-01', '前天 · 12-01'], ['今天', today, '今天 · 12-03'], ['今日', today, '今天 · 12-03'],
    ['明天', '2026-12-04', '明天 · 12-04'], ['大后天', '2026-12-06', '大后天 · 12-06'],
    ['后天', '2026-12-05', '后天 · 12-05'], ['周日', '2026-12-06', '周日 · 12-06'],
    ['下周一', '2026-12-07', '下周一 · 12-07'], ['2026-12-20', '2026-12-20', '2026-12-20'],
    ['12月5日', '2026-12-05', '12月5日 · 12-05'], ['01-01', '2027-01-01', '01-01'],
  ])('resolves %s from the reference day', (query, date, label) => {
    expect(parseSearchDateJump(query, today)).toEqual({ date, label })
  })
  it.each(['明天 开会', '明天 #架构', '明天 !', '>今天', '今天 明天', '2026-02-30', '13-01', '', '复盘'])(
    'keeps %j out of date navigation', query => expect(parseSearchDateJump(query, today)).toBeNull())
})
