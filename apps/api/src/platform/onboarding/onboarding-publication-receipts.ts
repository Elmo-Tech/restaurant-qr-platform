import { Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, open, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageStorageService } from '../../storage/image-storage.service';
import { finalAssetPath, stagingFileName } from './onboarding-branding';

/**
 * A durable private receipt exists BEFORE any committed onboarding image is published. Receipts are never removed by
 * ordinary sweeps: a publisher may be delayed for an arbitrarily long time, even past another worker's cleanup, and
 * may crash immediately after its late write. Keeping the receipt lets a later sweep find that public file. UUID paths
 * and fingerprints are server-generated; the ordinary all-reference ownership guard still decides whether to unlink.
 */
export type PublicationIdentity = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
};

const RECEIPT = /^\.published-([0-9a-f-]{36})\.(jpg|png|webp)$/;
const DIRECTORY = '.onboarding-staging';
const logger = new Logger('OnboardingPublicationReceipts');

function identity(input: PublicationIdentity) {
  const name = stagingFileName(input.id, input.mimeType);
  const assetPath = finalAssetPath(input.id, input.mimeType);
  if (
    !name ||
    !assetPath ||
    !Number.isInteger(input.sizeBytes) ||
    input.sizeBytes < 1 ||
    input.sizeBytes > 5 * 1024 * 1024 ||
    !/^[0-9a-f]{64}$/.test(input.sha256)
  )
    throw new Error('Invalid onboarding publication identity.');
  return { name, assetPath };
}

async function readReceipt(path: string): Promise<string> {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > 512)
      throw new Error('Invalid publication receipt.');
    const bytes = Buffer.alloc(513);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    if (bytesRead > 512 || bytesRead !== info.size)
      throw new Error('Invalid publication receipt.');
    return bytes.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** Unlike a boolean integrity check, this distinguishes a missing/changed file from a transient I/O failure. */
export async function inspectPublicationFile(
  path: string,
  input: PublicationIdentity,
): Promise<'ok' | 'missing' | 'error'> {
  try {
    identity(input);
    const handle = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== input.sizeBytes) return 'missing';
      const bytes = Buffer.alloc(input.sizeBytes + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await handle.read(
          bytes,
          length,
          bytes.length - length,
          length,
        );
        if (!bytesRead) break;
        length += bytesRead;
      }
      return length === input.sizeBytes &&
        createHash('sha256').update(bytes.subarray(0, length)).digest('hex') ===
          input.sha256
        ? 'ok'
        : 'missing';
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ELOOP' ? 'missing' : 'error';
  }
}

export async function ensurePublicationReceipt(
  images: ImageStorageService,
  input: PublicationIdentity,
): Promise<void> {
  const { name } = identity(input);
  const directory = join(images.getUploadDir(), DIRECTORY);
  const target = join(directory, `.published-${name}`);
  const content = JSON.stringify({
    id: input.id,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
    sha256: input.sha256,
  });
  // Publication is post-commit and staging must already exist. Recreating a missing directory here would mask a lost
  // mount and let recovery mistake a storage outage for missing assets.
  const temporary = join(directory, `.tmp-${randomUUID()}`);
  try {
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
    try {
      await link(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    // A corrupted or unrelated receipt never authorizes publication.
    if ((await readReceipt(target)) !== content)
      throw new Error('Publication receipt identity changed.');
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

/** Revisit every receipt, including those whose case or staging row has already been removed. */
export async function sweepPublicationReceipts(
  images: ImageStorageService,
): Promise<void> {
  const directory = join(images.getUploadDir(), DIRECTORY);
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  let failures = 0;
  for (const name of names) {
    const match = RECEIPT.exec(name);
    if (!match) continue;
    try {
      const parsed: unknown = JSON.parse(
        await readReceipt(join(directory, name)),
      );
      if (!parsed || typeof parsed !== 'object')
        throw new Error('Invalid receipt.');
      const value = parsed as PublicationIdentity;
      const checked = identity(value);
      if (`.published-${checked.name}` !== name)
        throw new Error('Receipt identity changed.');
      // This verifies the exact fingerprint and asks the database's all-reference/ownership guard before unlinking.
      // Missing files are harmless. Changed fingerprints and I/O errors fail closed and remain for later inspection.
      await images.deleteStagedImage({
        assetPath: checked.assetPath,
        mimeType: value.mimeType,
        sizeBytes: value.sizeBytes,
        sha256: value.sha256,
      });
    } catch {
      // A single unavailable or malformed receipt must not prevent other receipts from being reconciled.
      failures += 1;
    }
  }
  if (failures)
    logger.warn(
      `${failures} onboarding publication receipt(s) could not be reconciled; the sweep will retry.`,
    );
}
