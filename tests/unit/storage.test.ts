import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JsonFileStorage } from '../../src/main/storage';
import type { AppData } from '../../src/shared/types';
import { createEmptyAppData } from '../../src/shared/validation';

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

const date = '2026-12-02';

function snapshot(reflection: string): AppData {
  return {
    ...createEmptyAppData(),
    summaries: {
      [date]: { date, reflection, nextDayFocus: '', updatedAt: '2026-12-02T10:00:00.000Z' },
    },
  };
}

describe('JsonFileStorage', () => {
  let directory: string;
  let storage: JsonFileStorage;

  beforeEach(async () => {
    await mkdir(tmpdir(), { recursive: true });
    directory = await mkdtemp(join(tmpdir(), 'dayclear-storage-'));
    storage = new JsonFileStorage(directory);
  });

  afterEach(async () => {
    vi.mocked(rename).mockClear();
    await rm(directory, { recursive: true, force: true });
  });

  it('creates the data directory and starts empty when the primary file is missing', async () => {
    const nested = join(directory, 'new', 'profile');
    expect(await new JsonFileStorage(nested).load()).toEqual(createEmptyAppData());
    expect(await readdir(nested)).toEqual([]);
  });

  it('persists formatted UTF-8 JSON and reloads it in a new instance', async () => {
    const data = snapshot('完成了第一项任务');
    expect(await storage.save(data)).toEqual(data);
    const text = await readFile(join(directory, 'data.json'), 'utf8');
    expect(text).toContain('\n  "version": 1');
    expect(text).toContain('完成了第一项任务');
    expect(await new JsonFileStorage(directory).load()).toEqual(data);
    expect(await readdir(directory)).toEqual(['data.json']);
  });

  it('normalizes an incomplete legacy file on load', async () => {
    await writeFile(join(directory, 'data.json'), '{"todos": []}');
    expect(await storage.load()).toEqual(createEmptyAppData());
  });

  it('retains the preceding valid snapshot as the backup', async () => {
    const first = snapshot('第一版');
    await storage.save(first);
    await storage.save(snapshot('第二版'));
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(first);
  });

  it('preserves a recognized newer primary and its backup on load, save, and import', async () => {
    const currentPath = join(directory, 'data.json');
    const backupPath = join(directory, 'data.json.bak');
    const newer = JSON.stringify({ ...snapshot('新版内容'), version: 2, extra: '新版字段' });
    const originalBackup = JSON.stringify(snapshot('备份内容'));
    await writeFile(currentPath, newer);
    await writeFile(backupPath, originalBackup);

    await expect(storage.load()).rejects.toThrow(/版本/);
    await expect(storage.save(snapshot('旧版本写入'))).rejects.toThrow(/版本/);
    expect(await storage.importJson(backupPath)).toMatchObject({ ok: false, error: expect.stringMatching(/版本/) });
    expect(await readFile(currentPath, 'utf8')).toBe(newer);
    expect(await readFile(backupPath, 'utf8')).toBe(originalBackup);
    expect((await readdir(directory)).sort()).toEqual(['data.json', 'data.json.bak']);
  });

  it('recovers an unrelated file that happens to have a version field', async () => {
    await writeFile(join(directory, 'data.json'), '{"version":2,"widget":"other app"}');
    expect(await storage.load()).toEqual(createEmptyAppData());
    expect((await readdir(directory)).some(name => name.startsWith('data.json.corrupt.'))).toBe(true);
  });

  it('preserves the corrupt bytes and repairs the primary from a valid backup across restarts', async () => {
    const good = snapshot('可恢复的版本');
    const broken = Buffer.from([0x7b, 0xff, 0xfe]);
    await storage.save(good);
    await storage.save(snapshot('最新版本'));
    await writeFile(join(directory, 'data.json'), broken);

    expect(await storage.load()).toEqual(good);
    const preserved = (await readdir(directory)).filter(name => /^data\.json\.corrupt\.\d+$/.test(name));
    expect(preserved).toHaveLength(1);
    expect(await readFile(join(directory, preserved[0]!))).toEqual(broken);
    expect(await new JsonFileStorage(directory).load()).toEqual(good);
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(good);
  });

  it.each([undefined, 'not JSON', '{"unrelated": true}'])(
    'recovers empty data when the primary is corrupt and the backup is %s',
    async backup => {
      await writeFile(join(directory, 'data.json'), '{broken');
      if (backup !== undefined) await writeFile(join(directory, 'data.json.bak'), backup);
      expect(await storage.load()).toEqual(createEmptyAppData());
      expect((await readdir(directory)).some(name => name.startsWith('data.json.corrupt.'))).toBe(true);
      expect(await storage.load()).toEqual(createEmptyAppData());
    },
  );

  it('retains a good backup when a save replaces a corrupt primary', async () => {
    const good = snapshot('第一版');
    await storage.save(good);
    await storage.save(snapshot('第二版'));
    await writeFile(join(directory, 'data.json'), '{"unrelated":true}');
    await storage.save(snapshot('修复版'));
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(good);
  });

  it('commits rapid cumulative snapshots in invocation order and lets queued reads see them', async () => {
    const lines: string[] = [];
    const states = Array.from({ length: 30 }, (_, index) => {
      lines.push('第 ' + (index + 1) + ' 条');
      return snapshot(lines.join('\n'));
    });
    const writes = states.map(state => storage.save(state));
    const readAfterWrites = storage.load();
    expect(await Promise.all(writes)).toEqual(states);
    expect(await readAfterWrites).toEqual(states.at(-1));
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(states.at(-2));
    expect(await readdir(directory)).not.toContain('data.json.tmp');
  });

  it('captures a snapshot before the caller edits the input again', async () => {
    const data = snapshot('原文');
    const write = storage.save(data);
    data.summaries[date]!.reflection = '后续编辑';
    await write;
    expect(await storage.load()).toEqual(snapshot('原文'));
  });

  it.each(['EPERM', 'EBUSY'])('retries an atomic replacement after a transient %s', async code => {
    await storage.save(snapshot('第一版'));
    vi.mocked(rename).mockClear().mockRejectedValueOnce(Object.assign(new Error('locked'), { code }));
    const second = snapshot('第二版');
    await storage.save(second);
    expect(rename).toHaveBeenCalledTimes(2);
    expect(await storage.load()).toEqual(second);
  });

  it('keeps the current data and accepts the next queued write after a failed save', async () => {
    const good = snapshot('第一版');
    await storage.save(good);
    vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error('disk full'), { code: 'ENOSPC' }));
    const failed = storage.save(snapshot('无法写入'));
    const read = storage.load();
    const next = storage.save(snapshot('重试'));
    await expect(failed).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(await read).toEqual(good);
    await next;
    expect(await storage.load()).toEqual(snapshot('重试'));
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(good);
  });

  it('preserves the previous export and cleans up when publishing a replacement fails', async () => {
    const path = join(directory, 'export.json');
    const previous = snapshot('previous');
    await storage.exportJson(path, previous);
    const files = await readdir(directory);
    vi.mocked(rename).mockRejectedValueOnce(new Error('rename failed'));
    await expect(storage.exportJson(path, snapshot('replacement'))).rejects.toThrow('rename failed');
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(previous);
    expect(await readdir(directory)).toEqual(files);
  });

  it('exports a readable backup and atomically imports it over existing data', async () => {
    const path = join(directory, '备份.json');
    const exported = snapshot('导出的内容');
    const before = snapshot('原有内容');
    await storage.save(before);
    await storage.exportJson(path, exported);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(exported);
    expect(await storage.load()).toEqual(before);
    expect(await storage.importJson(path)).toEqual({ ok: true, data: exported });
    expect(await new JsonFileStorage(directory).load()).toEqual(exported);
    expect(JSON.parse(await readFile(join(directory, 'data.json.bak'), 'utf8'))).toEqual(before);
  });

  it.each([undefined, '{broken', '{"hello":"world"}'])(
    'rejects unreadable or invalid imports without changing stored data (%s)',
    async invalid => {
      const before = snapshot('现有内容');
      await storage.save(before);
      const path = join(directory, 'import.json');
      if (invalid !== undefined) await writeFile(path, invalid);
      expect(await storage.importJson(path)).toMatchObject({ ok: false, error: expect.stringMatching(/[\u3400-\u9fff]/) });
      expect(await storage.load()).toEqual(before);
      expect(await readdir(directory)).not.toContain('data.json.bak');
    },
  );
});
