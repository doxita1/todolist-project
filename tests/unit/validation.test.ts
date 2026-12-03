import { describe, expect, it } from 'vitest';
import {
  createEmptyAppData, DEFAULT_SETTINGS, isValidTimeKey, parseImportedBackup, parseStoredAppData, validateAndNormalizeAppData,
} from '../../src/shared/validation';

describe('app data normalization', () => {
  it('normalizes template timing independently and omits missing or invalid fields', () => {
    const templates = [{ dueTime: '08:30', estimateMinutes: 20.2 }, { dueTime: '24:00', estimateMinutes: 481 }, {},
      { dueTime: '9:00', estimateMinutes: 30 }].map((fields, index) => ({ title: `模板${index}`, ...fields }));
    const [valid, invalid, legacy, partial] = validateAndNormalizeAppData({ templates }).templates;
    expect(valid).toMatchObject({ dueTime: '08:30', estimateMinutes: 20 });
    for (const template of [invalid, legacy]) {
      expect(template).not.toHaveProperty('dueTime');
      expect(template).not.toHaveProperty('estimateMinutes');
    }
    expect(partial).not.toHaveProperty('dueTime');
    expect(partial.estimateMinutes).toBe(30);
  });
  it.each([true, false, undefined, null, 'true', 1])('normalizes reduced motion %j', reducedMotion => {
    expect(validateAndNormalizeAppData({ settings: { reducedMotion } }).settings.reducedMotion).toBe(reducedMotion === true);
    expect(createEmptyAppData().settings.reducedMotion).toBe(false);
  });
  it.each(['auto', 'soft', 'crystal', 'marimba'])('preserves the %s completion sound', soundStyle => {
    expect(parseImportedBackup(JSON.stringify({ version: 1, settings: { soundStyle } })))
      .toMatchObject({ ok: true, data: { settings: { soundStyle } } });
  });
  it.each([undefined, null, 'unknown', 1])('uses the theme sound for missing or invalid styles (%j)', soundStyle => {
    expect(validateAndNormalizeAppData({ settings: { soundStyle } }).settings.soundStyle).toBe('auto');
    expect(createEmptyAppData().settings.soundStyle).toBe('auto');
  });
  it.each(['small', 'normal', 'large', 'huge', undefined, null])('normalizes backup font scale %j', fontScale => {
    const imported = parseImportedBackup(JSON.stringify({ version: 1, todos: [], settings: { fontScale } }));
    expect(imported).toMatchObject({ ok: true, data: { settings: {
      fontScale: fontScale === 'small' || fontScale === 'large' ? fontScale : 'normal',
    } } });
    expect(createEmptyAppData().settings.fontScale).toBe('normal');
  });
  it('round-trips canonical time keys and omits malformed or missing times from v1 backups', () => {
    const valid = ['00:00', '09:00', '14:30', '23:59'];
    const invalid = ['9:00', '14：30', '24:00', '14:60', ' 09:00', '09:00\n', null, undefined, 930, ''];
    const data = validateAndNormalizeAppData({ version: 1,
      todos: [...[...valid, ...invalid].map(dueTime => ({ title: '日程', dueTime })), { title: '旧待办' }] });
    expect(valid.every(isValidTimeKey)).toBe(true);
    expect(invalid.some(isValidTimeKey)).toBe(false);
    expect(data.todos.slice(0, valid.length).map(todo => todo.dueTime)).toEqual(valid);
    for (const todo of data.todos.slice(valid.length)) expect(todo).not.toHaveProperty('dueTime');
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it('round-trips recurrence and successor IDs alongside unchanged legacy v1 tasks', () => {
    const data = validateAndNormalizeAppData({ version: 1, todos: [
      ...['daily', 'weekdays', 'weekly', 'monthly'].map(recurrence => ({ title: '排练', recurrence, nextSpawnedId: ' next ' })),
      { title: '旧待办' }, { title: '无效', recurrence: '每周', nextSpawnedId: '  ' },
      { title: '无效类型', recurrence: 1, nextSpawnedId: 1 },
    ] });
    expect(data.todos.slice(0, 4).map(todo => todo.recurrence)).toEqual(['daily', 'weekdays', 'weekly', 'monthly']);
    expect(data.todos.slice(0, 4).every(todo => todo.nextSpawnedId === 'next')).toBe(true);
    for (const todo of data.todos.slice(4)) {
      expect(todo).not.toHaveProperty('recurrence');
      expect(todo).not.toHaveProperty('nextSpawnedId');
    }
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it.each([undefined, null, false, 123, '', '  \n', '  会议室 06\n参考资料  '])('round-trips v1 scratchpads (%j)', note => {
    const date = '2026-12-03';
    const data = validateAndNormalizeAppData({ version: 1, summaries: { [date]: { note } } });
    if (typeof note === 'string' && note.trim()) expect(data.summaries[date].note).toBe(note);
    else expect(data.summaries[date]).not.toHaveProperty('note');
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it('rounds in-range estimates, omits invalid values and round-trips older and newer todos together', () => {
    const values = [1, 29.5, 480, 0.9, 480.1, undefined, null, '45', -1, 0, Infinity, NaN];
    const data = validateAndNormalizeAppData({ version: 1, todos: values.map(estimateMinutes => ({ title: '读书', estimateMinutes })) });
    expect(data.todos.slice(0, 3).map(todo => todo.estimateMinutes)).toEqual([1, 30, 480]);
    for (const todo of data.todos.slice(3)) expect(todo).not.toHaveProperty('estimateMinutes');
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it('keeps optional whole focus seconds through a v1 round trip and drops invalid values', () => {
    const values = [45, undefined, null, '10', -1, 0, 0.5, Infinity, NaN];
    const data = validateAndNormalizeAppData({ version: 1, todos: values.map(focusSeconds => ({ title: '读书', focusSeconds })) });
    expect(data.todos[0].focusSeconds).toBe(45);
    for (const todo of data.todos.slice(1)) expect(todo).not.toHaveProperty('focusSeconds');
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it('loads v1 backups without trash and safely normalizes recent deletions', () => {
    const legacy = { version: 1, todos: [{ id: 'live', title: '保留' }] };
    expect(parseImportedBackup(JSON.stringify(legacy))).toMatchObject({ ok: true, data: { trash: [] } });
    const deletedAt = '2026-12-03T12:00:00.000Z';
    const entry = { item: { id: 'gone', title: ' 恢复 ', tags: ['阅读'] }, deletedAt };
    const data = validateAndNormalizeAppData({ ...legacy, trash: [
      null, {}, { item: { id: 'bad-time', title: '无效' }, deletedAt: '123' }, { ...entry, item: {} },
      { ...entry, item: legacy.todos[0] }, { ...entry, item: { title: '无编号' } },
      entry, { ...entry, deletedAt: '2026-12-01T00:00:00Z' },
    ] });
    expect(data.trash).toHaveLength(1);
    expect(data.trash?.[0]).toMatchObject({ deletedAt, item: { id: 'gone', title: '恢复', tags: ['阅读'], subtasks: [] } });
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it.each(['smooth', 'fulfilled', 'calm', 'tired'])('round-trips the %s mood in a v1 backup', mood => {
    const raw = { version: 1, summaries: { '2026-12-03': { reflection: '', mood } } };
    const data = validateAndNormalizeAppData(raw);
    expect(data.summaries['2026-12-03']?.mood).toBe(mood);
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });

  it.each([undefined, null, 'happy', 1, {}])('ignores absent or invalid moods (%j) without losing notes', mood => {
    const raw = { summaries: { '2026-12-03': { reflection: '草稿', mood } } };
    const summary = validateAndNormalizeAppData(raw).summaries['2026-12-03'];
    expect(summary?.reflection).toBe('草稿');
    expect(summary).not.toHaveProperty('mood');
  });

  it.each(['compact', 'comfortable', 'spacious'])('preserves %s density across backup imports', density => {
    const raw = { version: 1, settings: { density } };
    const data = validateAndNormalizeAppData(raw);
    expect(data.settings.density).toBe(density);
    expect(parseImportedBackup(JSON.stringify(raw))).toEqual({ ok: true, data });
  });

  it.each([{}, { density: 'large' }, { density: null }])('defaults legacy or invalid density to comfortable', settings => {
    expect(validateAndNormalizeAppData({ settings }).settings.density).toBe('comfortable');
  });

  it('upgrades legacy schedules and repairs malformed custom days on import', () => {
    const templates = [
      {}, { schedule: { kind: 'custom', days: [7, 3, 3, 0, -1, 1, 8, 2.5, '4'] } },
      { schedule: { kind: 'custom', days: [] } }, { schedule: { kind: 'custom' } }, { schedule: { kind: 'weekly' } },
    ].map((row, index) => ({ ...row, title: '模板' + index }));
    const data = validateAndNormalizeAppData({ templates });
    expect(data.templates.map(template => template.schedule)).toEqual([
      { kind: 'daily' }, { kind: 'custom', days: [1, 3, 7] }, { kind: 'daily' }, { kind: 'daily' }, { kind: 'daily' },
    ]);
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });
  it('creates independent defaults for each new database', () => {
    const first = createEmptyAppData();
    const second = createEmptyAppData();
    first.settings.theme = 'dark';
    expect(second.settings).toEqual(DEFAULT_SETTINGS);
    expect(first.todos).not.toBe(second.todos);
    expect(first.templates).not.toBe(second.templates);
    expect(first.summaries).not.toBe(second.summaries);
  });

  it.each([null, 7, 'old', [], { todos: {}, templates: null, summaries: [], settings: 'dark' }])(
    'normalizes missing collections and malformed top-level data', raw => {
      expect(validateAndNormalizeAppData(raw)).toEqual(createEmptyAppData());
    },
  );

  it('recovers titled legacy items and original IDs while repairing invalid data', () => {
    const raw = {
      todos: [
        null,
        { title: '   ', id: 'empty' },
        {
          title: '  梳理需求 ', date: '2024-02-29', completed: true, priority: 'high',
          tags: ['工作', 7, '', ' 工作 '], subtasks: [{ title: '盘点', completed: true }, null],
        },
        { id: 'todo-legacy-1', title: '有编号', bucket: 'day', date: '2026-02-30', carryOverCount: -2 },
        { id: 'todo-legacy-1', title: '重复编号', bucket: 'inbox', date: '2024-02-29', status: 'unknown' },
      ],
      templates: [{ title: '晨读', enabled: false, tags: 'invalid' }],
      settings: { theme: 'dark', alwaysOnTop: 'false', compactMode: true, minimizeToTray: false },
      summaries: {
        '2024-02-29': { date: '2026-01-01', reflection: '按期完成', nextDayFocus: 9 },
        '2026-02-30': { reflection: '无效日期' },
      },
    };
    const before = structuredClone(raw);
    const data = validateAndNormalizeAppData(raw);
    expect(data.todos).toHaveLength(3);
    expect(data.todos[0]).toMatchObject({
      title: '梳理需求', date: '2024-02-29', bucket: 'day', priority: 'high', status: 'completed',
      tags: ['工作'], subtasks: [{ id: expect.any(String), title: '盘点', completed: true }],
    });
    expect(data.todos[1]).toMatchObject({ id: 'todo-legacy-1', bucket: 'inbox', date: null, carryOverCount: 0 });
    expect(data.todos[2]).toMatchObject({ status: 'pending', date: null });
    expect(new Set(data.todos.map(todo => todo.id)).size).toBe(3);
    expect(data.templates[0]).toMatchObject({ title: '晨读', enabled: false, tags: [], priority: 'normal' });
    expect(data.summaries).toEqual({
      '2024-02-29': { date: '2024-02-29', reflection: '按期完成', nextDayFocus: '', updatedAt: expect.any(String) },
    });
    expect(data.settings).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark', compactMode: true, minimizeToTray: false });
    expect(validateAndNormalizeAppData(raw)).toEqual(data);
    expect(validateAndNormalizeAppData(data)).toEqual(data);
    expect(raw).toEqual(before);
  });

  it.each(['miku', 'miku-dark'])('preserves %s when loading settings and importing versioned backups', theme => {
    const partial = { version: 1, settings: { theme } };
    const data = validateAndNormalizeAppData(partial);
    expect(data.settings).toEqual({ ...DEFAULT_SETTINGS, theme });
    expect(parseStoredAppData(JSON.stringify(partial))).toEqual({ ok: true, data });
    expect(parseImportedBackup(JSON.stringify(partial))).toEqual({ ok: true, data });
    expect(parseImportedBackup(JSON.stringify(data))).toEqual({ ok: true, data });
  });

  it('preserves carry-over links and template identity across repeated loads', () => {
    const source = { id: 'source', title: '任务', date: '2026-12-01', status: 'carried_over', carriedToId: 'copy', carriedToDate: '2026-12-02' };
    const copy = { id: 'copy', title: '任务', date: '2026-12-02', carriedFromId: 'source', originDate: '2026-12-01', carryOverCount: 1, templateId: 'routine' };
    const data = validateAndNormalizeAppData({ todos: [source, copy], templates: [{ id: 'routine', title: '任务' }] });
    const parsed = parseImportedBackup(JSON.stringify(data));
    expect(parsed).toEqual({ ok: true, data });
    expect(data.todos[0]).toMatchObject(source);
    expect(data.todos[1]).toMatchObject(copy);
  });
});

describe('backup identification', () => {
  it('accepts an empty DayClear database and UTF-8 BOM exports', () => {
    const data = createEmptyAppData();
    expect(parseImportedBackup('\uFEFF' + JSON.stringify(data))).toEqual({ ok: true, data });
  });

  it('accepts an unversioned legacy todo list', () => {
    const result = parseImportedBackup('{"todos":[{"title":"旧任务"}]}');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.todos[0]).toMatchObject({ title: '旧任务', bucket: 'inbox' });
  });

  it.each([
    { summaries: { '2026-12-01': { nextDayFocus: '交稿' } } },
    { templates: [{ title: '固定待办', enabled: true, tags: ['日常'] }] },
    { settings: { globalQuickAddShortcut: 'Control+Shift+Space' } },
    { version: 1, templates: [{ title: '晨读' }] },
    { version: 1, settings: { theme: 'dark' } },
  ])('accepts identifiable partial DayClear data', partial => {
    expect(parseImportedBackup(JSON.stringify(partial))).toEqual({ ok: true, data: validateAndNormalizeAppData(partial) });
  });

  it('identifies a newer DayClear format so disk recovery can preserve it', () => {
    const future = '{"version":2,"todos":[]}';
    expect(parseStoredAppData(future)).toMatchObject({ ok: false, reason: 'unsupported_version' });
    expect(parseImportedBackup(future)).toEqual({ ok: false, error: expect.any(String) });
  });

  it.each([
    '{', '[]', 'null', '{}', '{"version":1}', '{"settings":{"volume":2}}', '{"todos":"wrong"}',
    '{"settings":{"theme":"dark"}}', '{"summaries":{"foo":"bar"}}', '{"templates":[{"title":"Newsletter"}]}',
    '{"todos":[null,3]}',
  ])(
    'rejects unsupported input %s with a Chinese message', source => {
      const result = parseImportedBackup(source);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/[\u4e00-\u9fff]/u);
    },
  );
});
