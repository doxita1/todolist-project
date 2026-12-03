import { describe, expect, it, vi } from 'vitest';
import { quickDateCases, invalidOffsets } from './quick-date-cases';
import { applyQuickDateToken, extractNoteLinesToBatchItems, mergeBulkTodoText, parseBulkSubtaskLines, parseBulkTodoLines, parseQuickDraft, parseQuickInput, toggleTagInQuickInput } from '../../src/shared/parser';

describe('scratchpad extraction', () => {
  const today = '2026-12-02', date = '2026-12-07';
  const note = '- 整理周报 #工作 ! ~20m\n  \n- 明天 09:30 每周 预约牙医';
  const first = { title: '整理周报', bucket: 'day', date, tags: ['工作'], priority: 'high', estimateMinutes: 20 };
  const second = { title: '预约牙医', bucket: 'day', date: '2026-12-03', dueTime: '09:30', recurrence: 'weekly' };

  it('defaults to the note date and resolves relative dates from today', () => {
    expect(extractNoteLinesToBatchItems(note, today, date)).toMatchObject([first, second]);
  });
  it('uses only selected text, falling back to the full note for a whitespace selection', () => {
    const selectionStart = note.lastIndexOf('-');
    expect(extractNoteLinesToBatchItems(note, today, date, { selectionStart, selectionEnd: note.length }))
      .toMatchObject([second]);
    expect(extractNoteLinesToBatchItems(note, today, date, { selectionStart: selectionStart - 3, selectionEnd: selectionStart }))
      .toMatchObject([first, second]);
  });
  it('skips empty input and preserves a literal line when checklist parsing yields nothing', () => {
    expect(extractNoteLinesToBatchItems('  \n ', today, date)).toEqual([]);
    expect(extractNoteLinesToBatchItems(' --- ', today, date)).toMatchObject([{ title: '---', date }]);
  });
});

it('splits checklist titles literally, preserves completion, and caps nonempty items', () => {
  const raw = ' - [X] 明天 09:00 #原文  \r\n- [ ] 第二步\n3. 第三步\n① ☑ 第四步\n1) 五\n• 六\n* 七\n- [ ]\n\n1.5 公斤';
  expect(parseBulkSubtaskLines(raw)).toEqual(['明天 09:00 #原文', '第二步', '第三步', '第四步', '五', '六', '七', '1.5 公斤']
    .map((title, i) => ({ title, completed: i === 0 || i === 3 })));
  const numbered = Array.from({ length: 55 }, (_, i) => `${i}. step ${i}`);
  expect(parseBulkSubtaskLines('☑️完成\n☐待办')).toEqual([
    { title: '完成', completed: true }, { title: '待办', completed: false },
  ]);
  expect(parseBulkSubtaskLines(numbered.join('\n\n')).map(item => item.title)).toEqual(numbered.slice(0, 50).map((_, i) => 'step ' + i));
});

describe('soft schedule time', () => {
  const reference = '2026-12-02';
  it.each([
    ['9:00', '09:00'], ['09:30', '09:30'], ['14:30', '14:30'], ['14：30', '14:30'], ['23:59', '23:59'],
    ['0点', '00:00'], ['9点', '09:00'], ['14点', '14:00'], ['14点半', '14:30'],
    ['早上9点', '09:00'], ['上午9点', '09:00'], ['上午9点半', '09:30'], ['上午10点15', '10:15'], ['上午10点15分', '10:15'],
    ['中午12点', '12:00'], ['中午12点半', '12:30'], ['下午3点', '15:00'], ['下午3点半', '15:30'],
    ['下午14点', '14:00'], ['下午12点', '12:00'], ['晚上8点', '20:00'], ['晚间8点', '20:00'], ['晚上8点半', '20:30'],
  ])('normalizes %s across quick and bulk entry', (token, dueTime) => {
    expect(parseQuickInput('评审\t' + token)).toMatchObject({ title: '评审', dueTime });
    expect(parseBulkTodoLines('- [x] ' + token + '　评审')[0]).toMatchObject({ title: '评审', dueTime, completed: true });
  });
  it.each(['14:30', '25:99 评审', '25:00 评审', '14:99 评审', '评审 24点半', '会上14点', '下午3点见',
    '评审 14:30。', '评审 9:0', '评审 9点60分', '看文档 https://example.com:8080/a', '看文档 http://example.com/14:30'])(
    'preserves literal input %s', text => {
      expect(parseQuickInput(text)).toEqual({ title: text, tags: [], priority: 'normal' });
    });
  it('retains dismissed, preserved and subsequent time tokens', () => {
    for (const options of [{ ignoreTimeParse: true }, { preserveTitle: true }]) {
      const parsed = parseQuickInput('评审 下午3点', reference, options);
      expect(parsed).toEqual({ title: '评审 下午3点', tags: [], priority: 'normal' });
      expect(parseBulkTodoLines('评审 下午3点', reference, options)).toEqual([{ ...parsed, completed: false }]);
    }
    expect(parseQuickInput('09:00 对比 14:30')).toMatchObject({ title: '对比 14:30', dueTime: '09:00' });
  });
  it('combines time with date, effort, recurrence, tags and priority', () => {
    expect(parseQuickInput('明天 下午3点半 项目评审 ~45m 每周 #工作 !', reference)).toMatchObject({
      date: '2026-12-03', dueTime: '15:30', title: '项目评审', estimateMinutes: 45, recurrence: 'weekly', tags: ['工作'], priority: 'high',
    });
    for (const date of ['12月3日', '12-03']) {
      const parsed = parseQuickInput(date + ' 评审 ~1.5h', reference);
      expect(parsed).toMatchObject({ date: '2026-12-03', title: '评审', estimateMinutes: 90 });
      expect(parsed).not.toHaveProperty('dueTime');
    }
  });
});

describe('recurrence tokens', () => {
  const reference = '2026-12-02';
  it.each([
    ['每天', 'daily'], ['每日', 'daily'], ['工作日', 'weekdays'], ['每个工作日', 'weekdays'],
    ['每周', 'weekly'], ['每月', 'monthly'],
  ])('recognizes a standalone %s in quick and bulk input', (token, recurrence) => {
    const text = token + '　核对账单 #财务 ~15m';
    const parsed = parseQuickInput(text, reference);
    expect(parsed).toMatchObject({ title: '核对账单', recurrence, tags: ['财务'], estimateMinutes: 15 });
    expect(parseBulkTodoLines('- [ ] ' + text, reference)).toEqual([{ ...parsed, completed: false }]);
  });
  it('retains literal and dismissed tokens in titles', () => {
    for (const literal of ['每天', '每周一 开会', '我的工作日', '写作 每月。']) {
      expect(parseQuickInput(literal, reference)).toEqual({ title: literal, tags: [], priority: 'normal' });
    }
    for (const options of [{ ignoreRecurrenceParse: true }, { preserveTitle: true }]) {
      expect(parseBulkTodoLines('读书 每天', reference, options)[0])
        .toEqual({ title: '读书 每天', priority: 'normal', tags: [], completed: false });
    }
  });
  it.each([['下周一', '2026-12-07'], ['周三', '2026-12-09'], ['12月5日', '2026-12-05']])(
    'keeps %s available to the date parser', (token, date) => {
      expect(parseQuickInput('开会 ' + token + ' 每周', reference)).toMatchObject({ title: '开会', recurrence: 'weekly', date });
    });
});

describe('quick-add chips', () => {
  it('adds or removes complete tags, preserving similar names and URL fragments', () => {
    expect(toggleTagInQuickInput('  开会  ', '工作')).toBe('开会 #工作');
    expect(toggleTagInQuickInput('开会#工作 #工作组 #工作 https://example.org/#工作', '工作'))
      .toBe('开会 #工作组 https://example.org/#工作');
    expect(toggleTagInQuickInput('#工作', '工作')).toBe('');
    expect(toggleTagInQuickInput('', 'a-b_2')).toBe('#a-b_2');
  });
  it('switches or clears date tokens without changing dates embedded in prose or tags', () => {
    expect(applyQuickDateToken('', '明天')).toBe('明天');
    expect(applyQuickDateToken('明天会更好 #今天', '今天')).toBe('今天 明天会更好 #今天');
    expect(applyQuickDateToken('今天 开会 今天', '下周一')).toBe('下周一 开会');
    expect(applyQuickDateToken('下周一 开会', '下周一')).toBe('开会');
    expect(applyQuickDateToken('周五 开会', '明天', '周五')).toBe('明天 开会');
    expect(parseQuickDraft('明天 #工作', '2026-12-03').dateToken).toBe('明天');
  });
});

describe('parseBulkTodoLines', () => {
  it('recognizes indented Markdown checklists, Unicode bullets and numbered lists', () => {
    const done = ['- [x]', '* [x]', '- [X]', '[x]', '[✓]', '✓', '✅'];
    const pending = ['- [ ]', '* [ ]', '[ ]', '☐', '○', '-', '*', '+', '•', '·', '1.', '12)', '2、'];
    const markers = [...done, ...pending];
    const result = parseBulkTodoLines(markers.map(marker => '  ' + marker + '  写信').join('\r\n'));
    expect(result).toEqual(markers.map((_, index) => ({
      title: '写信', completed: index < done.length, priority: 'normal', tags: [],
    })));
    expect(parseBulkTodoLines('1、写信')[0].title).toBe('写信');
  });

  it('parses dates, priority and tags independently and merges editable source tokens', () => {
    const raw = ' - [x] 明天 提交 #工作 !\n2、 周五 回顾 #记录 !重要\n• 12-10 归档';
    expect(parseBulkTodoLines(raw, '2026-12-02')).toEqual([
      { title: '提交', tags: ['工作'], priority: 'high', date: '2026-12-03', dateLabel: '明天 · 12-03', completed: true },
      { title: '回顾', tags: ['记录'], priority: 'high', date: '2026-12-04', dateLabel: '周五 · 12-04', completed: false },
      { title: '归档', tags: [], priority: 'normal', date: '2026-12-10', dateLabel: '12-10', completed: false },
    ]);
    expect(mergeBulkTodoText(raw)).toBe('明天 提交 #工作 ! 周五 回顾 #记录 !重要 12-10 归档');
  });

  it('ignores dividers, whitespace and bare markers and preserves single-line prose', () => {
    expect(parseBulkTodoLines(' ---\n===\r\n\t\n- [ ] \n * [x]\n✅\n•\n1.')).toEqual([]);
    expect(parseBulkTodoLines(' 1.5 公斤 ')).toEqual([
      { title: '1.5 公斤', tags: [], priority: 'normal', completed: false },
    ]);
  });

  it('retains every item in a hundred-line checklist in paste order', () => {
    const titles = Array.from({ length: 100 }, (_, i) => '事项 ' + (i + 1));
    expect(parseBulkTodoLines(titles.map(title => '- ' + title).join('\n')).map(line => line.title)).toEqual(titles);
  });
});

describe('parseQuickInput', () => {
  it.each([
    ['~15m', 15], ['~30m', 30], ['~45min', 45], ['~15分', 15], ['~45分钟', 45],
    ['~1h', 60], ['~1.5h', 90], ['~2hr', 120], ['~1小时', 60], ['~1.5小时', 90],
    ['~2小时', 120], ['~半小时', 30], ['~1m', 1], ['~8h', 480], ['~1.01h', 61],
  ])('parses standalone estimate %s alongside tags, dates and priority', (token, minutes) => {
    expect(parseQuickInput(`明天 整理 ${token} 文档 #工作 !`, '2026-12-02')).toMatchObject({
      title: '整理 文档', estimateMinutes: minutes, date: '2026-12-03', tags: ['工作'], priority: 'high',
    });
  });

  it.each(['~0m', '~999m', '~8.01小时', '~0.01h', '~1..5h', '约~30m', '~2hours', 'https://a.org/~1h'])(
    'leaves invalid or embedded estimate %s intact', token => {
      expect(parseQuickInput('整理 ' + token)).toEqual({ title: '整理 ' + token, tags: [], priority: 'normal' });
    },
  );

  it('keeps an estimate-only title and parses each pasted task independently', () => {
    expect(parseQuickInput('  ~30m  ')).toMatchObject({ title: '~30m', estimateMinutes: 30 });
    expect(parseBulkTodoLines('- [x] 初稿 ~半小时\n- 校对 ~1h\n- 归档 ~0m')).toEqual([
      { title: '初稿', estimateMinutes: 30, completed: true, tags: [], priority: 'normal' },
      { title: '校对', estimateMinutes: 60, completed: false, tags: [], priority: 'normal' },
      { title: '归档 ~0m', completed: false, tags: [], priority: 'normal' },
    ]);
  });

  it('extracts ordered unique Chinese and English tags with digits, hyphens and underscores', () => {
    expect(parseQuickInput('  写周报 #工作   for  #team-2 #下周_3 #工作  review ')).toEqual({
      title: '写周报 for review', tags: ['工作', 'team-2', '下周_3'], priority: 'normal',
    });
  });

  it.each(['!', '！', '!重要', '!高', '！重要', '！高'])('detects standalone priority token %s', marker => {
    expect(parseQuickInput(`整理 ${marker} 文档`)).toEqual({ title: '整理 文档', tags: [], priority: 'high' });
    expect(parseQuickInput(`整理文档\t${marker}`).title).toBe('整理文档');
  });

  it('keeps 重要 as a tag, with independently parsed priority', () => {
    expect(parseQuickInput('提交 #重要')).toEqual({ title: '提交', tags: ['重要'], priority: 'normal' });
    expect(parseQuickInput('提交 #重要 !')).toEqual({ title: '提交', tags: ['重要'], priority: 'high' });
  });

  it('preserves ordinary punctuation, URL fragments and exclamation marks within words', () => {
    const text = 'Hello! 完工！ wow!高 https://example.org/!重要?foo=1#part !important';
    expect(parseQuickInput(text)).toEqual({ title: text, tags: [], priority: 'normal' });
  });

  it('uses the trimmed original text when all tokens were removed', () => {
    expect(parseQuickInput(' #tag  !高  ')).toEqual({ title: '#tag  !高', tags: ['tag'], priority: 'high' });
    expect(parseQuickInput(' \t ')).toEqual({ title: '', tags: [], priority: 'normal' });
  });
});

describe('standalone quick dates', () => {
  const wednesday = '2026-12-02';
  it.each([
    ['今天', wednesday], ['今日', wednesday],
    ['明天', '2026-12-03'], ['明日', '2026-12-03'],
    ['后天', '2026-12-04'], ['大后天', '2026-12-05'],
  ])('resolves %s against local today and previews its date', (token, date) => {
    expect(parseQuickInput(token + ' 提交评审材料 #工作 !重要', wednesday)).toEqual({
      date, dateLabel: token + ' · ' + date.slice(5), title: '提交评审材料', tags: ['工作'], priority: 'high',
    });
  });

  it.each([
    ['一', '07', '07'], ['二', '08', '08'], ['三', '09', '09'], ['四', '03', '10'],
    ['五', '04', '11'], ['六', '05', '12'], ['日', '06', '13'], ['天', '06', '13'],
  ])('resolves both weekday spellings and next-week forms for %s', (day, upcoming, nextWeek) => {
    for (const prefix of ['周', '星期']) {
      const token = prefix + day;
      expect(parseQuickInput('提交\t' + token + '　材料', wednesday)).toMatchObject({
        date: '2026-12-' + upcoming, title: '提交 材料',
      });
      expect(parseQuickInput('提交材料 下' + token, wednesday).date).toBe('2026-12-' + nextWeek);
    }
  });

  it.each([
    ['12月10日', '2026-12-10'], ['1月1号', '2027-01-01'], ['12-02', wednesday],
    ['01-31', '2027-01-31'], ['2/1', '2027-02-01'], ['12/10', '2026-12-10'],
    ['2026-12-25', '2026-12-25'], ['2024-02-29', '2024-02-29'],
  ])('resolves explicit date %s', (token, date) => {
    expect(parseQuickInput('交稿 ' + token, wednesday)).toMatchObject({ date, title: '交稿' });
  });

  it('crosses week, month and year boundaries and validates leap days in the selected year', () => {
    expect(parseQuickInput('明天 跨年', '2026-12-31').date).toBe('2027-01-01');
    expect(parseQuickInput('下周一 开会', '2023-12-31').date).toBe('2024-01-01');
    expect(parseQuickInput('2/29 归档', '2023-03-01').date).toBe('2024-02-29');
    expect(parseQuickInput('2/29 归档', '2023-01-01').date).toBeUndefined();
  });

  it.each(['2月30日', '00-10', '13/1', '2026-02-29', '2026-2-01', '12月0号', '明天会更好',
    '说到明天', '明天，', 'https://example.org/明天#工作', 'www.example.org/12-10'])(
    'leaves %s untouched', token => {
      const text = '记录 ' + token;
      expect(parseQuickInput(text, wednesday)).toEqual({ title: text, tags: [], priority: 'normal' });
    },
  );

  it('keeps the trimmed original when removing the date would leave no title', () => {
    expect(parseQuickInput('  明天  ', wednesday)).toEqual({ title: '明天', tags: [], priority: 'normal' });
    expect(parseQuickInput(' 明日  #工作 ! ', wednesday)).toEqual({
      title: '明日  #工作 !', tags: ['工作'], priority: 'high',
    });
  });

  it('retains additional dates and preserves a dismissed date alongside parsed tags and priority', () => {
    expect(parseQuickInput('明天 对比 周五', wednesday)).toMatchObject({ title: '对比 周五', date: '2026-12-03' });
    expect(parseQuickInput('明天 会更好 #心情 !', wednesday, { ignoreDateParse: true })).toEqual({
      title: '明天 会更好', tags: ['心情'], priority: 'high',
    });
  });

  it('uses the local calendar date by default', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59));
      expect(parseQuickInput('明天 跨年').date).toBe('2027-01-01');
    } finally {
      vi.useRealTimers();
    }
  });
});
it.each(quickDateCases)('schedules %s from %s', (token, reference, date) => {
  const raw = '计划 ' + token;
  expect(parseQuickInput(raw, reference)).toMatchObject({ title: '计划', date });
  expect(parseQuickInput(raw, reference, { ignoreDateParse: true }).title).toBe(raw);
});

it.each(invalidOffsets)('keeps invalid offset %s literal', token => {
  const raw = '计划 ' + token;
  expect(parseQuickInput(raw)).toEqual({ title: raw, priority: 'normal', tags: [] });
});
