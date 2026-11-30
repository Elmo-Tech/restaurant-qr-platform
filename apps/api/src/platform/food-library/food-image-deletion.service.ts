import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { FoodImageDeletion, Prisma } from '../../generated/prisma/client';
import { ImageStorageService } from '../../storage/image-storage.service';
import { PlatformAuditService } from '../platform-audit.service';
import type { PlatformAdminPrincipal } from '../platform-auth.service';
import type { FoodImagePermanentDeleteDto } from './food-library.dto';
import {
  foodImageChanged,
  foodImageTransaction,
} from './food-library-transaction';

type Actor = Pick<PlatformAdminPrincipal, 'adminId' | 'email'>;
type Tx = Prisma.TransactionClient;

const blocked = (code: string, message: string) =>
  new ConflictException({ error: { code, message } });
const missing = () =>
  new NotFoundException({
    error: { code: 'FOOD_IMAGE_NOT_FOUND', message: 'Image not found.' },
  });

@Injectable()
export class FoodImageDeletionService {
  private readonly logger = new Logger(FoodImageDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly storage: ImageStorageService,
  ) {}

  private async inUse(tx: Tx, assetPath: string) {
    const filename = assetPath.slice('/media/'.length);
    const rows = await tx.$queryRaw<{ used: boolean }[]>`
      SELECT public.food_library_path_in_use(${filename}) AS used
    `;
    // Fail closed on unexpected result shape.
    return rows.length !== 1 || rows[0].used !== false;
  }

  async pending() {
    return this.prisma.foodImageDeletion.findMany({
      where: { completedAt: null },
      orderBy: [{ requestedAt: 'asc' }, { imageId: 'asc' }],
      take: 50,
      select: { imageId: true, name: true, requestedAt: true },
    });
  }

  async remove(id: string, dto: FoodImagePermanentDeleteDto, admin: Actor) {
    if (dto.confirmation !== 'DELETE')
      throw blocked(
        'FOOD_IMAGE_DELETE_CONFIRMATION_REQUIRED',
        'Confirm permanent deletion.',
      );
    const receipt = await foodImageTransaction(this.prisma, async (tx) => {
      const previous = await tx.foodImageDeletion.findUnique({
        where: { imageId: id },
      });
      if (previous) {
        if (previous.expectedRevision !== dto.expectedRevision)
          throw foodImageChanged();
        return previous;
      }
      const row = await tx.foodImageAsset.findUnique({ where: { id } });
      if (!row) throw missing();
      if (row.revision !== dto.expectedRevision) throw foodImageChanged();
      if (row.status !== 'ARCHIVED')
        throw blocked(
          'FOOD_IMAGE_NOT_ARCHIVED',
          'Archive the image before deleting it.',
        );
      try {
        await this.storage.assertFoodLibraryDeletionTarget(row);
      } catch {
        throw blocked(
          'FOOD_IMAGE_DELETE_MEDIA_INVALID',
          'Storage identity could not be verified. Keep the image archived.',
        );
      }
      if (await this.inUse(tx, row.assetPath))
        throw blocked(
          'FOOD_IMAGE_IN_USE',
          'This image is still referenced. Keep it archived.',
        );
      const receipt = await tx.foodImageDeletion.create({
        data: {
          imageId: row.id,
          name: row.name,
          assetPath: row.assetPath,
          mimeType: row.mimeType,
          sizeBytes: row.sizeBytes,
          sha256: row.sha256,
          expectedRevision: row.revision,
        },
      });
      const deleted = await tx.foodImageAsset.deleteMany({
        where: { id, revision: row.revision, status: 'ARCHIVED' },
      });
      if (deleted.count !== 1) throw foodImageChanged();
      // The existing cascade removes only this image's tag links.
      await this.audit.record(
        {
          admin,
          action: 'platform.food_image_deleted',
          details: { imageId: id, cleanup: 'PENDING' },
        },
        tx,
      );
      return receipt;
    });
    return this.cleanup(receipt, admin);
  }

  async retry(id: string, admin: Actor) {
    const receipt = await this.prisma.foodImageDeletion.findUnique({
      where: { imageId: id },
    });
    if (!receipt) throw missing();
    return this.cleanup(receipt, admin);
  }

  /** The receipt commits before the filesystem write. If unlink or the final
   * audit fails, retrying is safe; missing files are idempotent. Never restore
   * a deleted asset or expose a client-provided path. */
  private async cleanup(receipt: FoodImageDeletion, admin: Actor) {
    if (receipt.completedAt)
      return { id: receipt.imageId, cleanupPending: false };
    try {
      const safe = await foodImageTransaction(this.prisma, async (tx) => {
        const owner = await tx.foodImageAsset.findUnique({
          where: { assetPath: receipt.assetPath },
          select: { id: true },
        });
        return !owner && !(await this.inUse(tx, receipt.assetPath));
      });
      if (!safe) return { id: receipt.imageId, cleanupPending: true };
      await this.storage.deleteFoodLibraryFile(receipt);
      await foodImageTransaction(this.prisma, async (tx) => {
        const result = await tx.foodImageDeletion.updateMany({
          where: { imageId: receipt.imageId, completedAt: null },
          data: { completedAt: new Date() },
        });
        if (result.count === 1)
          await this.audit.record(
            {
              admin,
              action: 'platform.food_image_storage_cleanup_completed',
              details: { imageId: receipt.imageId },
            },
            tx,
          );
      });
      return { id: receipt.imageId, cleanupPending: false };
    } catch {
      this.logger.warn(`Food image cleanup pending: ${receipt.imageId}`);
      return { id: receipt.imageId, cleanupPending: true };
    }
  }
}
