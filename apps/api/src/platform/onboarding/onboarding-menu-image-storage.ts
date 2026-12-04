import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  beginStagedWrite,
  finishStagedWrite,
  isStagedWritePending,
} from './onboarding-staging-pending';
import {
  ensurePublicationReceipt,
  inspectPublicationFile,
  sweepPublicationReceipts,
} from './onboarding-publication-receipts';
import {
  ImageStorageService,
  MAX_IMAGE_BYTES,
  MEDIA_PUBLIC_PATH_PREFIX,
} from '../../storage/image-storage.service';

/** A dot-directory: the public `/media` static route (default `dotfiles: ignore`) never serves it. */
export const STAGING_DIRECTORY = '.onboarding-staging';

const EXTENSION: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};
const STAGED_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export type StagedFileIdentity = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
};

/**
 * The only code that touches the private onboarding staging directory. Every file name is built from a
 * server-generated UUID and a whitelisted extension; nothing client-supplied ever reaches the filesystem.
 */
@Injectable()
export class OnboardingMenuImageStorage {
  constructor(private readonly images: ImageStorageService) {}

  private directory() {
    return join(this.images.getUploadDir(), STAGING_DIRECTORY);
  }

  beginWrite(id: string, createDirectory: boolean) {
    return beginStagedWrite(this.directory(), id, createDirectory);
  }

  finishWrite(id: string) {
    return finishStagedWrite(this.directory(), id);
  }

  isWritePending(id: string) {
    return isStagedWritePending(this.directory(), id);
  }

  fileName(id: string, mimeType: string): string | null {
    const extension = EXTENSION[mimeType];
    const name = extension ? `${id}.${extension}` : '';
    return STAGED_FILE.test(name) ? name : null;
  }

  async write(
    id: string,
    mimeType: string,
    buffer: Buffer,
    createDirectory = true,
  ): Promise<void> {
    const name = this.fileName(id, mimeType);
    if (!name) throw new Error('Unsupported staged image identity.');
    if (createDirectory)
      await mkdir(this.directory(), { recursive: true, mode: 0o700 });
    await writeFile(join(this.directory(), name), buffer, { flag: 'wx' });
  }

  /** Reads at most MAX_IMAGE_BYTES; a missing, linked or oversized file reads as null. */
  async read(id: string, mimeType: string): Promise<Buffer | null> {
    const name = this.fileName(id, mimeType);
    if (!name) return null;
    try {
      const handle = await open(
        join(this.directory(), name),
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size < 1 || info.size > MAX_IMAGE_BYTES)
          return null;
        const buffer = Buffer.alloc(info.size);
        const { bytesRead } = await handle.read(buffer, 0, info.size, 0);
        return bytesRead === info.size ? buffer : null;
      } finally {
        await handle.close();
      }
    } catch {
      return null;
    }
  }

  async storageAvailable(): Promise<boolean> {
    try {
      const [root, staging] = await Promise.all([
        stat(this.images.getUploadDir()),
        stat(this.directory()),
      ]);
      return root.isDirectory() && staging.isDirectory();
    } catch {
      return false;
    }
  }

  async availability(
    image: StagedFileIdentity,
  ): Promise<'available' | 'missing' | 'error'> {
    const name = this.fileName(image.id, image.mimeType);
    if (!name || !(await this.storageAvailable())) return 'error';
    const [staged, published] = await Promise.all([
      inspectPublicationFile(join(this.directory(), name), image),
      inspectPublicationFile(join(this.images.getUploadDir(), name), image),
    ]);
    if (staged === 'ok' || published === 'ok') return 'available';
    return staged === 'error' || published === 'error' ? 'error' : 'missing';
  }

  async verify(image: StagedFileIdentity): Promise<boolean> {
    const buffer = await this.read(image.id, image.mimeType);
    return (
      !!buffer &&
      buffer.length === image.sizeBytes &&
      createHash('sha256').update(buffer).digest('hex') === image.sha256
    );
  }

  async remove(id: string, mimeType: string): Promise<void> {
    if (await this.isWritePending(id)) return;
    const name = this.fileName(id, mimeType);
    if (name) await this.removeFile(name);
  }

  async removeFile(name: string): Promise<void> {
    if (!STAGED_FILE.test(name)) return;
    try {
      await unlink(join(this.directory(), name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  publicPath(id: string, mimeType: string): string {
    const name = this.fileName(id, mimeType);
    if (!name) throw new Error('Unsupported staged image identity.');
    return `${MEDIA_PUBLIC_PATH_PREFIX}${name}`;
  }

  /** Only call after the menu transaction committed. The atomic hard link cannot expose a partial file. */
  async promote(image: StagedFileIdentity): Promise<string> {
    const path = this.publicPath(image.id, image.mimeType);
    const name = this.fileName(image.id, image.mimeType)!;
    const fingerprint = { ...image, assetPath: path };
    await ensurePublicationReceipt(this.images, image);
    if (await this.images.verifyImageIntegrity(fingerprint)) return path;
    if (!(await this.verify(image)))
      throw new Error('Staged image unavailable.');
    try {
      await link(
        join(this.directory(), name),
        join(this.images.getUploadDir(), name),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if (!(await this.images.verifyImageIntegrity(fingerprint))) {
      throw new Error('Published image identity changed.');
    }
    return path;
  }

  sweepPublicationReceipts(): Promise<void> {
    return sweepPublicationReceipts(this.images);
  }

  async listFiles(): Promise<{ name: string; modifiedMs: number }[]> {
    let names: string[];
    try {
      const root = await lstat(this.directory());
      if (!root.isDirectory()) return [];
      names = await readdir(this.directory());
    } catch {
      return [];
    }
    const files: { name: string; modifiedMs: number }[] = [];
    for (const name of names) {
      if (!STAGED_FILE.test(name)) continue;
      try {
        const info = await stat(join(this.directory(), name));
        if (info.isFile()) files.push({ name, modifiedMs: info.mtimeMs });
      } catch {
        // Removed concurrently.
      }
    }
    return files;
  }
}
