import { lstat, mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// A UUID is generated once and never reused. Its marker precedes any file write
// and remains until all writes and the ownership transaction have settled.
const pendingPath = (directory: string, id: string) => {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
  )
    throw new Error('Invalid staged image identity.');
  return join(directory, `.pending-${id}`);
};

export async function beginStagedWrite(
  directory: string,
  id: string,
  createDirectory: boolean,
) {
  if (createDirectory) await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(pendingPath(directory, id), '', { flag: 'wx', mode: 0o600 });
}

export async function finishStagedWrite(directory: string, id: string) {
  await unlink(pendingPath(directory, id));
}

export async function isStagedWritePending(directory: string, id: string) {
  try {
    await lstat(pendingPath(directory, id));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}
