import { randomUUID } from 'node:crypto';
import { constants, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppData } from '../shared/types';
import { mergeAppData, type MergeResult } from '../shared/merge';
import { decodeSyncCode } from '../shared/syncCode';
import {
  createEmptyAppData, parseImportedBackup, parseStoredAppData, validateAndNormalizeAppData,
} from '../shared/validation';

type ImportResult = ReturnType<typeof parseImportedBackup>;

function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return undefined;
    throw error;
  }
}

function serialize(data: AppData): string {
  return JSON.stringify(data, null, 2) + '\n';
}

async function replaceFile(source: string, destination: string): Promise<void> {
  // Windows file indexers can briefly lock the destination. Keep the last
  // committed file in place throughout the retries.
  const delays = [10, 25, 50, 100, 200];
  for (const delay of delays) {
    try {
      return await rename(source, destination);
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].some(code => hasCode(error, code))) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
  await rename(source, destination);
}

export class JsonFileStorage {
  private readonly primary: string;
  private readonly temp: string;
  private readonly backup: string;
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string) {
    this.primary = join(dataDir, 'data.json');
    this.temp = join(dataDir, 'data.json.tmp');
    this.backup = join(dataDir, 'data.json.bak');
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async readPrimary(): Promise<{ text: string; data: AppData | null } | undefined> {
    const text = await readIfPresent(this.primary);
    if (text === undefined) return undefined;
    const result = parseStoredAppData(text);
    if (result.ok) return { text, data: result.data };
    if (result.reason === 'unsupported_version') throw new Error(result.error);
    return { text, data: null };
  }

  private async preserveCorruptFile(): Promise<void> {
    for (let timestamp = Date.now(); ; timestamp++) {
      try {
        return await copyFile(this.primary, this.primary + '.corrupt.' + timestamp, constants.COPYFILE_EXCL);
      } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error;
      }
    }
  }

  load(): Promise<AppData> {
    return this.enqueue(() => this.loadCurrent());
  }

  private async loadCurrent(): Promise<AppData> {
    await mkdir(this.dataDir, { recursive: true });
    const current = await this.readPrimary();
    if (!current) return createEmptyAppData();
    if (current.data) return current.data;

    await this.preserveCorruptFile();
    const backupText = await readIfPresent(this.backup);
    const backup = backupText === undefined ? undefined : parseImportedBackup(backupText);
    const recovered = backup?.ok ? backup.data : createEmptyAppData();
    // Repair the primary too, so recovery survives another app restart.
    await writeFile(this.temp, serialize(recovered), 'utf8');
    await replaceFile(this.temp, this.primary);
    return recovered;
  }

  private async writeSnapshot(snapshot: AppData): Promise<AppData> {
    await mkdir(this.dataDir, { recursive: true });
    const current = await this.readPrimary();
    await writeFile(this.temp, serialize(snapshot), 'utf8');
    if (current?.data) {
      await writeFile(this.backup, current.text, 'utf8');
    }
    await replaceFile(this.temp, this.primary);
    return snapshot;
  }

  async save(data: AppData): Promise<AppData> {
    // Capture the caller's state before a preceding write can delay this one.
    const snapshot = validateAndNormalizeAppData(data);
    return this.enqueue(() => this.writeSnapshot(snapshot));
  }

  async exportJson(targetPath: string, data: AppData): Promise<void> {
    const json = serialize(validateAndNormalizeAppData(data));
    const temp = join(dirname(targetPath), `.dayclear-${randomUUID()}.tmp`);
    const handle = await open(temp, 'wx', 0o600);
    try {
      try { await handle.writeFile(json, 'utf8'); } finally { await handle.close(); }
      await rename(temp, targetPath);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  importJson(sourcePath: string): Promise<ImportResult> {
    return this.importBackup(() => this.readBackup(sourcePath), async data => ({ data: await this.writeSnapshot(data) }));
  }

  importMergeJson(sourcePath: string) {
    return this.importBackup(() => this.readBackup(sourcePath), incoming => this.mergeCurrent(incoming));
  }

  mergeSyncCode(rawCode: string) {
    return this.importBackup(() => decodeSyncCode(rawCode), incoming => this.mergeCurrent(incoming));
  }

  private async mergeCurrent(incoming: AppData): Promise<MergeResult> {
    const current = await this.loadCurrent();
    const merged = mergeAppData(current, incoming);
    if (merged.data !== current) await this.writeSnapshot(merged.data);
    return merged;
  }

  private async readBackup(path: string): Promise<ImportResult> {
    try {
      return parseImportedBackup(await readFile(path, 'utf8'));
    } catch {
      return { ok: false, error: '无法读取备份文件，请检查文件路径和访问权限。' };
    }
  }

  private importBackup<T>(read: () => Promise<ImportResult>, commit: (incoming: AppData) => Promise<T>) {
    return this.enqueue<({ ok: true } & T) | { ok: false; error: string }>(async () => {
      const result = await read();
      if (!result.ok) return result;
      try {
        return { ...await commit(result.data), ok: true };
      } catch (error) {
        const detail = error instanceof Error ? error.message : '';
        return { ok: false, error: '无法保存导入的数据。' + detail };
      }
    });
  }
}
