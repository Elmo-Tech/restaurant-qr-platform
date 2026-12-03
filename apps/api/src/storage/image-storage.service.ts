import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EnvConfig } from '../config/env.schema';
import { resolveUploadDir } from './upload-dir';
import { PrismaService } from '../database/prisma.service';

/** V1 supported image MIME types (FT-2, Section 5) -- exhaustive, never inferred from a file extension. */
const EXTENSION_BY_MIME_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const ALLOWED_IMAGE_MIME_TYPES = Object.keys(EXTENSION_BY_MIME_TYPE);
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Food library hard deletion accepts ONLY server-generated UUID paths.
const LIBRARY_FILE =
  /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png|webp)$/;
export function isFoodLibraryDeletionPath(assetPath: string): boolean {
  return LIBRARY_FILE.test(assetPath);
}
type StoredImageFingerprint = {
  assetPath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
};

/** Every asset this service ever writes/serves is addressed under this one public prefix (FT-2, Section 6) -- `main.ts` mounts the same upload directory at this exact static prefix. */
export const MEDIA_PUBLIC_PATH_PREFIX = '/media/';

/**
 * First-working-version local-disk image storage for Product/Category
 * images (FT-2, Section 3). This is deliberately the ONLY place in the
 * Backend that touches the filesystem for images -- Product/Category
 * business logic only ever calls `saveImage`/`deleteImage` and persists the
 * returned/existing `assetPath` string. Swapping to S3, Supabase Storage,
 * or any other object store later means replacing this one class, never
 * touching `ProductsService`/`CategoriesService`.
 *
 * MUST be replaced or explicitly confirmed before a real Production
 * deployment (DEPLOYMENT_ARCHITECTURE.md #40-44) -- local disk does not
 * survive container replacement/horizontal scaling.
 *
 * Every stored filename is server-generated (`randomUUID()`), never the
 * client-supplied original filename -- `deleteImage` also only ever accepts
 * an `assetPath` shaped exactly like something this service itself
 * returned, so a corrupted/unexpected value can never be used to escape the
 * upload directory (SECURITY_SPEC.md path-traversal requirement).
 */
@Injectable()
export class ImageStorageService {
  private readonly logger = new Logger(ImageStorageService.name);
  private readonly uploadDir: string;

  constructor(
    configService: ConfigService<EnvConfig, true>,
    @Inject(PrismaService)
    private readonly prisma?: Pick<PrismaService, '$queryRaw'>,
  ) {
    this.uploadDir = resolveUploadDir(
      configService.get('UPLOAD_LOCAL_DIR', { infer: true }),
    );
  }

  /** Used only by `main.ts` to mount the matching static-file route -- never by Product/Category business logic. */
  getUploadDir(): string {
    return this.uploadDir;
  }

  async saveImage(
    buffer: Buffer,
    mimeType: string,
  ): Promise<{ assetPath: string }> {
    const extension = EXTENSION_BY_MIME_TYPE[mimeType];
    if (!extension) {
      // Defensive only -- callers must validate the MIME type (see
      // `assertValidImageUpload`) before ever calling this.
      throw new Error(`Unsupported image MIME type: ${mimeType}`);
    }

    await mkdir(this.uploadDir, { recursive: true });
    const filename = `${randomUUID()}.${extension}`;
    await writeFile(join(this.uploadDir, filename), buffer);

    return { assetPath: `${MEDIA_PUBLIC_PATH_PREFIX}${filename}` };
  }

  /** Reserve a fresh server-owned canonical path before creating a staged
   * import upload record. No file is written until that reservation commits. */
  reserveImagePath(mimeType: string): string {
    const extension = EXTENSION_BY_MIME_TYPE[mimeType];
    if (!extension) throw new Error('Unsupported image MIME type.');
    return `${MEDIA_PUBLIC_PATH_PREFIX}${randomUUID()}.${extension}`;
  }

  async writeReservedImage(assetPath: string, buffer: Buffer, mimeType: string): Promise<void> {
    const extension = EXTENSION_BY_MIME_TYPE[mimeType];
    if (!extension || !isFoodLibraryDeletionPath(assetPath) ||
        !assetPath.endsWith('.' + extension) || buffer.length < 1 || buffer.length > MAX_IMAGE_BYTES)
      throw new Error('Invalid reserved image.');
    await mkdir(this.uploadDir, { recursive: true });
    await writeFile(join(this.uploadDir, this.filenameFromAssetPath(assetPath)!), buffer, { flag: 'wx' });
  }

  /** Retryable cleanup for a server-reserved, terminal import upload. The
   * same all-reference/ownership guard used by ordinary media cleanup
   * must permit deletion. An unavailable mount is not a successful cleanup. */
  async deleteStagedImage(input: StoredImageFingerprint): Promise<boolean> {
    // Do not unlink a different file at a reserved filename. An incomplete
    // write or a changed mount keeps the durable record for investigation.
    await this.assertFoodLibraryDeletionTarget(input);
    return this.deleteUnreferencedImage(input.assetPath);
  }

  /** Verify a previously validated upload, without trusting its file path or
   * reading unbounded bytes. Missing, changed or inaccessible files fail closed. */
  async verifyImageIntegrity(input: {
    assetPath: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  }): Promise<boolean> {
    const filename = this.filenameFromAssetPath(input.assetPath);
    const extension = EXTENSION_BY_MIME_TYPE[input.mimeType];
    if (
      !filename ||
      !extension ||
      !/^[a-f0-9-]+\.(jpg|png|webp)$/.test(filename) ||
      !filename.endsWith('.' + extension) ||
      !Number.isInteger(input.sizeBytes) ||
      input.sizeBytes < 1 ||
      input.sizeBytes > MAX_IMAGE_BYTES ||
      !/^[a-f0-9]{64}$/.test(input.sha256)
    )
      return false;
    try {
      const handle = await open(
        join(this.uploadDir, filename),
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== input.sizeBytes) return false;
        const buffer = Buffer.alloc(input.sizeBytes + 1);
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = await handle.read(
            buffer,
            length,
            buffer.length - length,
            length,
          );
          if (!bytesRead) break;
          length += bytesRead;
        }
        return (
          length === input.sizeBytes &&
          createHash('sha256').update(buffer.subarray(0, length)).digest('hex') ===
            input.sha256
        );
      } finally {
        await handle.close();
      }
    } catch {
      return false;
    }
  }

  /** Only missing files within an accessible storage root count as absent.
   * The operator must still verify the correct mounted volume at release time. */
  async assertFoodLibraryDeletionTarget(
    input: StoredImageFingerprint,
  ): Promise<void> {
    const extension = EXTENSION_BY_MIME_TYPE[input.mimeType];
    if (
      !isFoodLibraryDeletionPath(input.assetPath) ||
      !extension ||
      !input.assetPath.endsWith('.' + extension) ||
      !Number.isInteger(input.sizeBytes) ||
      input.sizeBytes < 1 ||
      input.sizeBytes > MAX_IMAGE_BYTES ||
      !/^[a-f0-9]{64}$/.test(input.sha256)
    )
      throw new Error('Unexpected food library storage identity.');
    const root = await stat(this.uploadDir);
    if (!root.isDirectory()) throw new Error('Uploads directory unavailable.');
    const filename = this.filenameFromAssetPath(input.assetPath)!;
    try {
      const file = await lstat(join(this.uploadDir, filename));
      if (!file.isFile() || !(await this.verifyImageIntegrity(input)))
        throw new Error('Food library file identity changed.');
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // The root was verified above; an absent file is an idempotent cleanup.
    }
  }

  /** Called only after the deletion receipt and database deletion commit.
   * Never unlink an unexpected file, symlink, or changed fingerprint. */
  async deleteFoodLibraryFile(input: StoredImageFingerprint): Promise<void> {
    await this.assertFoodLibraryDeletionTarget(input);
    if (!this.prisma) throw new Error('Media ownership check unavailable.');
    const rows = await this.prisma.$queryRaw<{ allowed: boolean }[]>`
      SELECT public.food_library_receipt_cleanup_allowed(
        ${input.assetPath}, ${input.mimeType}, ${input.sizeBytes}::integer, ${input.sha256}
      ) AS allowed
    `;
    if (rows.length !== 1 || rows[0].allowed !== true)
      throw new Error('Library cleanup receipt or ownership check failed.');
    await this.unlinkFile(this.filenameFromAssetPath(input.assetPath)!);
  }

  /** Throws on a genuine I/O failure -- callers decide whether that must fail the request (a brand-new orphaned upload) or only be logged (an old file being replaced, FT-2 Section 10). A missing file is treated as already-deleted, not an error. */
  async deleteImage(assetPath: string): Promise<void> {
    await this.deleteUnreferencedImage(assetPath);
  }

  private async deleteUnreferencedImage(assetPath: string): Promise<boolean> {
    const filename = this.filenameFromAssetPath(assetPath);
    if (!filename) return false;
    // No ordinary upload, replacement, or maintenance caller may unlink
    // a centrally owned path (including a durable deletion reservation).
    // Also retain any still-referenced file after an uncertain DB outcome.
    if (!this.prisma) throw new Error('Media ownership check unavailable.');
    const rows = await this.prisma.$queryRaw<{ allowed: boolean }[]>`
      SELECT public.food_library_tenant_cleanup_allowed(
        ${assetPath}, ${filename.toLowerCase()}
      ) AS allowed
    `;
    if (rows.length !== 1 || rows[0].allowed !== true) return false;
    await this.unlinkFile(filename);
    return true;
  }

  private async unlinkFile(filename: string): Promise<void> {
    try {
      await unlink(join(this.uploadDir, filename));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  /** Best-effort delete: failures are logged, never thrown -- a physical cleanup failure must never roll back a DB change that has already succeeded (FT-2, Section 10). */
  async deleteImageBestEffort(
    assetPath: string | null | undefined,
  ): Promise<void> {
    if (!assetPath) return;
    try {
      await this.deleteImage(assetPath);
    } catch (error) {
      this.logger.warn(
        `Failed to remove image asset "${assetPath}": ${String(error)}`,
      );
    }
  }

  private filenameFromAssetPath(assetPath: string): string | null {
    if (!assetPath.startsWith(MEDIA_PUBLIC_PATH_PREFIX)) return null;
    const filename = assetPath.slice(MEDIA_PUBLIC_PATH_PREFIX.length);
    if (
      filename === '' ||
      filename.includes('/') ||
      filename.includes('\\') ||
      filename.includes('..')
    ) {
      return null;
    }
    return filename;
  }
}
