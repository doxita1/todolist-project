import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

export function hasCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

export async function replaceFile(source: string, destination: string): Promise<void> {
  // Windows file indexers can briefly lock the destination. Keep the last
  // committed file in place throughout the retries.
  for (const delay of [10, 25, 50, 100, 200]) {
    try {
      return await rename(source, destination);
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].some(code => hasCode(error, code))) throw error;
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
  await rename(source, destination);
}

export async function writePrivateJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomUUID() + '.tmp';
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n', 'utf8');
    } finally {
      await handle.close();
    }
    await replaceFile(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
