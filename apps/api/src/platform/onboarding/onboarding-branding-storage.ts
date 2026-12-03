import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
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

  private async atomicWrite(target: string, buffer: Buffer, mode: number) {
    await mkdir(this.stagingDir, { recursive: true, mode: 0o700 });
    const temp = join(this.stagingDir, `.tmp-${randomUUID()}`);
    try {
      await writeFile(temp, buffer, { mode, flag: 'wx' });
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
  }

  async writeStaged(id: string, mime: string, buffer: Buffer): Promise<void> {
    const name = stagingFileName(id, mime);
    if (!name) throw new Error('Invalid staged asset identity.');
    // Staged files are private to the API process.
    await this.atomicWrite(join(this.stagingDir, name), buffer, 0o600);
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
   * Copies the staged bytes to the tenant media location (`/media/<id>.<ext>`) with a temp file + atomic rename.
   * The name is deterministic, so a retry after a crash overwrites the very same file instead of leaving a copy.
   */
  async copyToFinal(
    id: string,
    mime: string,
    buffer: Buffer,
  ): Promise<string> {
    const name = stagingFileName(id, mime);
    const assetPath = finalAssetPath(id, mime);
    if (!name || !assetPath) throw new Error('Invalid staged asset identity.');
    // Same mode as the Staff upload: the final file is public tenant media.
    await this.atomicWrite(join(this.root, name), buffer, 0o644);
    return assetPath;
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
