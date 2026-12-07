import { randomUUID } from 'node:crypto';
import { constants, copyFile, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { hasCode, replaceFile, writePrivateJson } from './atomicFile';
import { parseStoredAuthSession, type AuthSession } from '../shared/auth';
import type { AppData } from '../shared/types';
import { mergeAppData, mergeCloudAppData } from '../shared/merge';
import { decodeSyncCode } from '../shared/syncCode';
import {
  createEmptyAppData, normalizeCloudAppData, parseImportedBackup, parseStoredAppData, validateAndNormalizeAppData,
} from '../shared/validation';

type ImportResult = ReturnType<typeof parseImportedBackup>;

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

class SerializedStorage {
  private queue: Promise<void> = Promise.resolve();

  protected enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }
}

export class AuthSessionStorage extends SerializedStorage {
  private readonly path: string;

  constructor(dataDir: string) {
    super();
    this.path = join(dataDir, 'auth-session.json');
  }

  read(): Promise<AuthSession | null> {
    return this.enqueue(async () => {
      const text = await readIfPresent(this.path);
      if (text === undefined) return null;
      try { return parseStoredAuthSession(JSON.parse(text)); } catch { return null; }
    });
  }

  async save(session: AuthSession): Promise<{ ok: boolean; error?: string }> {
    const normalized = parseStoredAuthSession(session);
    if (!normalized) return { ok: false, error: '登录会话无效，请重新登录。' };
    return this.enqueue(async () => {
      try {
        await writePrivateJson(this.path, normalized);
        return { ok: true };
      } catch { return { ok: false, error: '无法保存登录会话。' }; }
    });
  }

  clear(): Promise<{ ok: boolean }> {
    return this.enqueue(async () => {
      try {
        await rm(this.path, { force: true });
        return { ok: true };
      } catch { return { ok: false }; }
    });
  }
}

export class JsonFileStorage extends SerializedStorage {
  private readonly primary: string;
  private readonly temp: string;
  private readonly backup: string;

  constructor(private readonly dataDir: string) {
    super();
    this.primary = join(dataDir, 'data.json');
    this.temp = join(dataDir, 'data.json.tmp');
    this.backup = join(dataDir, 'data.json.bak');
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
    return this.importBackup(() => this.readBackup(sourcePath), incoming => this.mergeImport(incoming));
  }

  mergeSyncCode(rawCode: string) {
    return this.importBackup(() => decodeSyncCode(rawCode), incoming => this.mergeImport(incoming));
  }

  private async mergeImport(incoming: AppData) {
    const { data, stats } = await this.mergeCurrent(incoming);
    return { data, stats };
  }

  async mergeCloudData(incoming: AppData) {
    try {
      const normalized = normalizeCloudAppData(incoming);
      if (!normalized) return { ok: false as const, error: '云端数据格式无效。' };
      const result = await this.enqueue(() => this.mergeCurrent(normalized, true));
      return { ok: true as const, ...result };
    } catch { return { ok: false as const, error: '无法保存合并的数据，请重试。' }; }
  }

  private async mergeCurrent(incoming: AppData, cloud = false) {
    const current = await this.loadCurrent();
    const merged = cloud ? mergeCloudAppData(current, incoming) : mergeAppData(current, incoming);
    const changed = merged.data !== current;
    if (changed) await this.writeSnapshot(merged.data);
    return { ...merged, changed };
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
