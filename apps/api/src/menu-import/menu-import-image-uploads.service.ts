import { createHash } from 'node:crypto';
import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ImageStorageService } from '../storage/image-storage.service';
import { assertValidImageUpload } from '../storage/image-file-validator';
import type { UploadedImageFile } from '../storage/uploaded-image-file';
import { imageContextKey, type ImageMatchRow, type ImageSelection } from '../menu/food-image-matching.service';

type Tx = Prisma.TransactionClient;
type Upload = Prisma.MenuImportImageUploadGetPayload<Record<string, never>>;
const DAY = 24 * 60 * 60 * 1000;
const MAX_DRAFT_BYTES = 100 * 1024 * 1024;
const CLEANUP_BATCH = 25;

function changed(rowId: string): ConflictException {
  return new ConflictException({ error: {
    code: 'FOOD_IMAGE_SELECTION_CHANGED', message: 'The uploaded draft image changed or expired.',
    details: { rowIds: [rowId] },
  } });
}

@Injectable()
export class MenuImportImageUploadsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MenuImportImageUploadsService.name);
  private timer?: ReturnType<typeof setInterval>;
  private sweeping = false;

  constructor(private readonly prisma: PrismaService, private readonly storage: ImageStorageService) {}

  onModuleInit() {
    // Bounded, idempotent maintenance. No new worker infrastructure.
    this.timer = setInterval(() => {
      if (this.sweeping) return;
      this.sweeping = true;
      void this.cleanup().finally(() => { this.sweeping = false; });
    }, 15 * 60 * 1000);
    this.timer.unref();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  candidate(upload: Upload) {
    return {
      rowId: upload.rowId, imageId: upload.id, expectedRevision: 0,
      assetPath: upload.assetPath, contextKey: upload.contextKey, manual: true as const, upload: true as const,
    };
  }

  async list(client: Tx, jobId: string) {
    return client.menuImportImageUpload.findMany({
      where: { jobId, state: 'STAGED', expiresAt: { gt: new Date() } },
      orderBy: { id: 'asc' },
    });
  }

  // The caller holds the authorized editable job lock. Commit the reservation
  // BEFORE physical creation so process interruption leaves a cleanup record.
  async reserve(tx: Tx, jobId: string, rowId: string, contextKey: string, file: UploadedImageFile) {
    assertValidImageUpload(file);
    if (await tx.menuImportImageUpload.findFirst({ where: { jobId, rowId, state: 'WRITING' }, select: { id: true } }))
      throw changed(rowId);
    const used = await tx.menuImportImageUpload.aggregate({ where: { jobId }, _sum: { sizeBytes: true } });
    if ((used._sum.sizeBytes ?? 0) + file.buffer.length > MAX_DRAFT_BYTES)
      throw new UnprocessableEntityException({ error: { code: 'IMPORT_IMAGE_UPLOAD_LIMIT', message: 'Temporary image storage for this import is full.' } });
    return tx.menuImportImageUpload.create({ data: {
      jobId, rowId, contextKey, assetPath: this.storage.reserveImagePath(file.mimetype),
      mimeType: file.mimetype, sizeBytes: file.buffer.length,
      sha256: createHash('sha256').update(file.buffer).digest('hex'),
      state: 'WRITING', expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    } });
  }

  // Caller holds the job lock again; acquire the reservation row lock before
  // writing so an expiry sweep cannot remove a file being created.
  async complete(tx: Tx, upload: Upload, currentKey: string, file: UploadedImageFile) {
    if (currentKey !== upload.contextKey) throw changed(upload.rowId);
    const claimed = await tx.menuImportImageUpload.updateMany({
      where: { id: upload.id, jobId: upload.jobId, state: 'WRITING', expiresAt: { gt: new Date() } },
      data: { expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    if (claimed.count !== 1) throw changed(upload.rowId);
    await this.storage.writeReservedImage(upload.assetPath, file.buffer, file.mimetype);
    await tx.menuImportImageUpload.updateMany({
      where: { jobId: upload.jobId, rowId: upload.rowId, state: 'STAGED' },
      data: { state: 'CLEANUP_PENDING' },
    });
    return tx.menuImportImageUpload.update({
      where: { id: upload.id }, data: { state: 'STAGED', expiresAt: new Date(Date.now() + 7 * DAY) },
    });
  }

  async abandon(id: string, jobId: string) {
    try {
      // Never undo a possibly committed STAGED upload on an ambiguous error.
      await this.prisma.menuImportImageUpload.updateMany({ where: { id, jobId, state: 'WRITING' }, data: { state: 'CLEANUP_PENDING' } });
      await this.cleanup(jobId);
    } catch { this.logger.warn('Draft image reservation cleanup will be retried.'); }
  }

  async resolve(tx: Tx, jobId: string, rows: readonly ImageMatchRow[], selections: readonly ImageSelection[]) {
    const result = new Map<string, Upload>();
    if (!selections.length) return result;
    const contexts = new Map(rows.map(row => [row.rowId, row.context]));
    const ids = selections.map(selection => Prisma.sql`${selection.imageId}::uuid`);
    // The job is locked by approval. This row lock also excludes the expiry
    // sweep until adoption/rollback has committed.
    await tx.$queryRaw`SELECT id FROM public.menu_import_image_uploads
      WHERE job_id = ${jobId}::uuid AND id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
    const uploads = await tx.menuImportImageUpload.findMany({
      where: { jobId, id: { in: selections.map(s => s.imageId) }, state: 'STAGED', expiresAt: { gt: new Date() } },
    });
    const byId = new Map(uploads.map(upload => [upload.id, upload]));
    for (const selection of selections) {
      const context = contexts.get(selection.rowId);
      const upload = byId.get(selection.imageId);
      if (!context || !upload || upload.rowId !== selection.rowId || selection.expectedRevision !== 0 ||
          imageContextKey(context) !== selection.contextKey)
        throw changed(selection.rowId);
      result.set(selection.rowId, upload);
    }
    const entries = [...result.entries()];
    for (let i = 0; i < entries.length; i += 4) {
      const verified = await Promise.all(entries.slice(i, i + 4).map(async ([rowId, upload]) =>
        ({ rowId, ok: await this.storage.verifyImageIntegrity(upload) })));
      const invalid = verified.find(row => !row.ok);
      if (invalid) throw changed(invalid.rowId);
    }
    return result;
  }

  // Called inside approval/discard transaction. Adopted files now belong
  // to live products/categories; remove only their staging record.
  async settle(tx: Tx, jobId: string, adoptedIds: string[] = []) {
    if (adoptedIds.length) await tx.menuImportImageUpload.deleteMany({ where: { jobId, id: { in: adoptedIds }, state: 'STAGED' } });
    await tx.menuImportImageUpload.updateMany({ where: { jobId, state: { in: ['WRITING','STAGED'] } }, data: { state: 'CLEANUP_PENDING' } });
  }

  async cleanup(jobId?: string) {
    try {
      const scope = jobId ? { jobId } : {};
      // Mark a bounded batch terminal; the status/expiry predicate is
      // rechecked after any concurrent approval or upload row lock releases.
      const expired = await this.prisma.menuImportImageUpload.findMany({
        where: { ...scope, state: { in: ['WRITING','STAGED'] }, expiresAt: { lte: new Date() } },
        select: { id: true }, take: CLEANUP_BATCH, orderBy: { expiresAt: 'asc' },
      });
      if (expired.length) await this.prisma.menuImportImageUpload.updateMany({
        where: { id: { in: expired.map(row => row.id) }, state: { in: ['WRITING','STAGED'] }, expiresAt: { lte: new Date() } },
        data: { state: 'CLEANUP_PENDING' },
      });
      const pending = await this.prisma.menuImportImageUpload.findMany({
        where: { ...scope, state: 'CLEANUP_PENDING' }, take: CLEANUP_BATCH, orderBy: { expiresAt: 'asc' },
      });
      for (const upload of pending) {
        try {
          if (await this.storage.deleteStagedImage(upload))
            await this.prisma.menuImportImageUpload.deleteMany({ where: { id: upload.id, state: 'CLEANUP_PENDING' } });
          else await this.prisma.menuImportImageUpload.updateMany({ where: { id: upload.id, state: 'CLEANUP_PENDING' }, data: { expiresAt: new Date() } });
        } catch {
          this.logger.warn('Deferred draft image cleanup.');
          // Move a failed item to the back of the bounded retry queue.
          await this.prisma.menuImportImageUpload.updateMany({
            where: { id: upload.id, state: 'CLEANUP_PENDING' }, data: { expiresAt: new Date() },
          });
        }
      }
    } catch { this.logger.warn('Draft image maintenance will retry.'); }
  }
}
