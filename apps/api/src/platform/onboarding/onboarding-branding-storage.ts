import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  link,
  mkdir,
  open,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { ImageStorageService } from '../../storage/image-storage.service';
import {
  beginStagedWrite,
  finishStagedWrite,
  isStagedWritePending,
} from './onboarding-staging-pending';
import {
  ensurePublicationReceipt,
  sweepPublicationReceipts,
} from './onboarding-publication-receipts';
import {
  finalAssetPath,
  isStagingTempFile,
  parseStagingFileName,
  stagingFileName,
} from './onboarding-branding';

/** Private directory under the upload root; the static `/media` mount never serves a dot-directory. */
export const STAGING_DIR_NAME = '.onboarding-staging';

export type ReadOutcome =
  | { kind: 'ok'; buffer: Buffer }
  /** Gone or not the exact bytes that were validated: permanent, never retry-able. */
  | { kind: 'missing' }
  /** An I/O error that may be transient. */
  | { kind: 'error' };

/**
 * Filesystem side of the onboarding branding staging. Every name is derived from a server-generated asset id
 * and a validated MIME type — never from client input. The staging directory is separate from the public tenant
 * media location, so a staged byte is never served until the attach step copies it to `/media/<id>.<ext>`.
 *
 * Deliberately uses the same upload root (and, for final files, the same `ImageStorageService.deleteImage` safety
 * checks) as the Staff branding upload instead of introducing a second storage backend.
 */
@Injectable()
export class OnboardingBrandingStorage {
  private readonly logger = new Logger(OnboardingBrandingStorage.name);

  constructor(private readonly images: ImageStorageService) {}

  private get root() {
    return this.images.getUploadDir();
  }

  get stagingDir() {
    return join(this.root, STAGING_DIR_NAME);
  }

  beginWrite(id: string, createDirectory: boolean) {
    return beginStagedWrite(this.stagingDir, id, createDirectory);
  }

  finishWrite(id: string) {
    return finishStagedWrite(this.stagingDir, id);
  }

  isWritePending(id: string) {
    return isStagedWritePending(this.stagingDir, id);
  }

  /** Recovery must not mistake a missing upload or staging directory for a deliberately missing asset. */
  async storageAvailable(): Promise<boolean> {
    try {
      const [root, staging] = await Promise.all([
        stat(this.root),
        stat(this.stagingDir),
      ]);
      return root.isDirectory() && staging.isDirectory();
    } catch {
      return false;
    }
  }

  private async atomicWrite(
    target: string,
    buffer: Buffer,
    mode: number,
    id: string,
    createDirectory = true,
  ) {
    if (createDirectory)
      await mkdir(this.stagingDir, { recursive: true, mode: 0o700 });
    const temp = join(this.stagingDir, `.tmp-${id}`);
    try {
      await writeFile(temp, buffer, { mode, flag: 'wx' });
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
  }

  async writeStaged(
    id: string,
    mime: string,
    buffer: Buffer,
    createDirectory = true,
  ): Promise<void> {
    const name = stagingFileName(id, mime);
    if (!name) throw new Error('Invalid staged asset identity.');
    // Recovery must not recreate staging if it disappears after the initial health check.
    await this.atomicWrite(
      join(this.stagingDir, name),
      buffer,
      0o600,
      id,
      createDirectory,
    );
  }

  private async readVerified(
    path: string,
    size: number,
    sha256: string,
  ): Promise<ReadOutcome> {
    try {
      const handle = await open(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size !== size) return { kind: 'missing' };
        const buffer = Buffer.alloc(size);
        let length = 0;
        while (length < size) {
          const { bytesRead } = await handle.read(
            buffer,
            length,
            size - length,
            length,
          );
          if (!bytesRead) break;
          length += bytesRead;
        }
        return length === size &&
          createHash('sha256').update(buffer).digest('hex') === sha256
          ? { kind: 'ok', buffer }
          : { kind: 'missing' };
      } finally {
        await handle.close();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // ELOOP: a symlink where the file should be — treated as not our file.
      return code === 'ENOENT' || code === 'ELOOP'
        ? { kind: 'missing' }
        : { kind: 'error' };
    }
  }

  readStaged(
    id: string,
    mime: string,
    size: number,
    sha256: string,
  ): Promise<ReadOutcome> {
    const name = stagingFileName(id, mime);
    return name
      ? this.readVerified(join(this.stagingDir, name), size, sha256)
      : Promise.resolve({ kind: 'missing' });
  }

  /** Reads the already-attached final file (preview after the attach step). */
  readFinal(
    id: string,
    mime: string,
    size: number,
    sha256: string,
  ): Promise<ReadOutcome> {
    const name = stagingFileName(id, mime);
    return name
      ? this.readVerified(join(this.root, name), size, sha256)
      : Promise.resolve({ kind: 'missing' });
  }

  /**
   * Publishes verified bytes to the tenant media location (`/media/<id>.<ext>`) with an atomic no-overwrite hard link.
   * The deterministic name and fingerprint make a retry idempotent without replacing an unrelated file.
   */
  async copyToFinal(id: string, mime: string, buffer: Buffer): Promise<string> {
    const name = stagingFileName(id, mime);
    const assetPath = finalAssetPath(id, mime);
    if (!name || !assetPath) throw new Error('Invalid staged asset identity.');
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    await ensurePublicationReceipt(this.images, {
      id,
      mimeType: mime,
      sizeBytes: buffer.length,
      sha256,
    });
    // Never overwrite a different file or recreate a missing staging directory during publication.
    const temporary = join(this.stagingDir, `.tmp-${randomUUID()}`);
    try {
      await writeFile(temporary, buffer, { mode: 0o644, flag: 'wx' });
      try {
        await link(temporary, join(this.root, name));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      if ((await this.readFinal(id, mime, buffer.length, sha256)).kind !== 'ok')
        throw new Error('Published branding identity changed.');
      return assetPath;
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
  }

  ensurePublicationReceipt(
    id: string,
    mimeType: string,
    sizeBytes: number,
    sha256: string,
  ): Promise<void> {
    return ensurePublicationReceipt(this.images, {
      id,
      mimeType,
      sizeBytes,
      sha256,
    });
  }

  sweepPublicationReceipts(): Promise<void> {
    return sweepPublicationReceipts(this.images);
  }

  async removeStaged(id: string, mime: string): Promise<void> {
    const name = stagingFileName(id, mime);
    if (!name) return;
    await unlink(join(this.stagingDir, name)).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
  }

  /**
   * Removes a copied-but-unattached final file. `ImageStorageService.deleteImage` refuses (silently) while any
   * tenant row still references the file, so a file already attached to a restaurant is never deleted.
   */
  async removeUnreferencedFinal(id: string, mime: string): Promise<void> {
    const assetPath = finalAssetPath(id, mime);
    if (assetPath) await this.images.deleteImage(assetPath);
  }

  async removeUnreferencedFinalBestEffort(
    id: string,
    mime: string,
  ): Promise<void> {
    try {
      await this.removeUnreferencedFinal(id, mime);
    } catch {
      this.logger.warn('Could not remove an unattached branding file.');
    }
  }

  /** Every regular file in the staging directory: its name and last-modified time. */
  async listStaging(): Promise<{ name: string; modifiedAt: Date }[]> {
    let names: string[];
    try {
      names = await readdir(this.stagingDir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const files: { name: string; modifiedAt: Date }[] = [];
    for (const name of names) {
      if (!parseStagingFileName(name) && !isStagingTempFile(name)) continue;
      const info = await stat(join(this.stagingDir, name)).catch(() => null);
      if (info?.isFile()) files.push({ name, modifiedAt: info.mtime });
    }
    return files;
  }

  async removeStagingFile(name: string): Promise<void> {
    if (!parseStagingFileName(name) && !isStagingTempFile(name)) return;
    await unlink(join(this.stagingDir, name)).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    });
  }
}
