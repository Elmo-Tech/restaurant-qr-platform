import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  eligible,
  FoodImageMatchingService,
} from '../../menu/food-image-matching.service';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ImageStorageService,
  isFoodLibraryDeletionPath,
  MAX_IMAGE_BYTES,
} from '../../storage/image-storage.service';
import { assertValidImageUpload } from '../../storage/image-file-validator';
import { readImageDimensions } from '../../storage/image-dimensions';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import { PlatformAuditService } from '../platform-audit.service';
import type { PlatformAdminPrincipal } from '../platform-auth.service';
import { isUuid } from './onboarding-details';
import {
  sanitizeOnboardingMenuDraft,
  type OnboardingMenuDraft,
} from './onboarding-menu';
import { OnboardingMenuImageStorage } from './onboarding-menu-image-storage';
import { canInitializeOnboardingStaging } from './onboarding-staging-guard';
import { readCaseMenu } from './onboarding-menu-state';
import {
  collectImageSlots,
  ONBOARDING_MENU_IMAGE_LIMITS as LIMITS,
  unconfirmedReplacements,
} from './onboarding-menu-workspace';
import type { CaseOutcome } from './onboarding-cases.service';
import {
  canRecoverMenu,
  canRecoverPublishedMenuImages,
  isEditable,
} from './onboarding-transitions';
import { createHash } from 'node:crypto';

const SWEEP_INTERVAL_MS = 60 * 60_000;
const ORPHAN_FILE_GRACE_MS = 60 * 60_000;
const MAX_SUGGESTION_ROWS = 50;

export type StagedImageView = {
  id: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  expiresAt: string;
  previewPath: string;
};

export type StagedRow = Prisma.OnboardingCaseMenuImageGetPayload<object>;

export type PublishImages =
  | {
      ok: true;
      /** Keyed by the entity path of the slot (`menus[0].categories[1].products[2]`). */
      staged: Map<string, StagedRow>;
      library: Map<string, { assetPath: string; revision: number }>;
    }
  | { ok: false; problems: string[] };

type ImageRefReason =
  'NOT_FOUND' | 'LIBRARY_NOT_ELIGIBLE' | 'LIBRARY_REVISION_CHANGED';

function fail(
  status: HttpStatus,
  code: string,
  message: string,
  extra: { problems?: string[]; details?: Record<string, unknown> } = {},
): never {
  throw new HttpException({ error: { code, message, ...extra } }, status);
}

export function stagedPreviewPath(caseId: string, imageId: string) {
  return `/platform/onboarding-cases/${caseId}/menu-images/${imageId}/preview`;
}
export const libraryPreviewPath = (imageId: string) =>
  `/platform/food-images/${imageId}/preview`;

const toView = (row: StagedRow): StagedImageView => ({
  id: row.id,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  width: row.width,
  height: row.height,
  expiresAt: row.expiresAt.toISOString(),
  previewPath: stagedPreviewPath(row.caseId, row.id),
});

/**
 * Platform-authorized image workspace for an onboarding case: operator uploads staged per case, explicit food
 * library selections, and the publish-time revalidation the menu writer relies on. Nothing here knows a Staff
 * session or a restaurant id; the case row is the only scope.
 */
@Injectable()
export class OnboardingMenuImagesService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(OnboardingMenuImagesService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: PlatformAuditService,
    private readonly storage: OnboardingMenuImageStorage,
    private readonly files: ImageStorageService,
    private readonly matching: FoodImageMatchingService,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const sweep = () =>
      void this.sweep().catch(() =>
        this.logger.warn('Onboarding menu image sweep failed.'),
      );
    sweep();
    this.timer = setInterval(sweep, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- case access

  private async lockEditableCase(tx: Prisma.TransactionClient, caseId: string) {
    if (!isUuid(caseId))
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
    const row = await tx.onboardingCase.findUnique({
      where: { id: caseId },
      select: {
        id: true,
        status: true,
        mode: true,
        menuDraft: true,
        importExpiresAt: true,
        restaurantId: true,
        restaurantProvisionedAt: true,
        menuPublishedAt: true,
        archivedAt: true,
        lastErrorCode: true,
      },
    });
    if (!row)
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    this.assertWorkspace(row);
    return row;
  }

  private assertWorkspace(
    row: Parameters<typeof canRecoverMenu>[0] & {
      lastErrorCode: string | null;
    },
  ) {
    if (
      (!isEditable(row.status as never) &&
        !canRecoverMenu(row) &&
        // After publication only the staged images may be repaired (see `resolveUnavailable`).
        !canRecoverPublishedMenuImages(row)) ||
      (row.mode !== 'REAL' && row.mode !== 'TRIAL')
    ) {
      fail(
        HttpStatus.CONFLICT,
        'ONBOARDING_NOT_EDITABLE',
        'This case can no longer be edited.',
        {
          details: { status: row.status },
        },
      );
    }
  }

  /** Mutating library routes: the case must exist and be an editable REAL/TRIAL case. */
  async requireWorkspace(caseId: string) {
    if (!isUuid(caseId))
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    const row = await this.prisma.onboardingCase.findUnique({
      where: { id: caseId },
      select: {
        status: true,
        mode: true,
        restaurantId: true,
        restaurantProvisionedAt: true,
        menuPublishedAt: true,
        archivedAt: true,
        lastErrorCode: true,
      },
    });
    if (!row)
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    this.assertWorkspace(row);
    return row;
  }

  private async savedDraft(caseId: string) {
    if (!isUuid(caseId))
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    const row = await this.prisma.onboardingCase.findUnique({
      where: { id: caseId },
      select: {
        mode: true,
        menuDraft: true,
        menuPublishedAt: true,
        importExpiresAt: true,
        importReviewed: true,
        menuProvenance: true,
        importGrantId: true,
        importGrantExpiresAt: true,
        importGrantRevokedAt: true,
      },
    });
    if (!row)
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    return readCaseMenu(row);
  }

  // ------------------------------------------------------------------- staging

  async stage(
    admin: PlatformAdminPrincipal,
    caseId: string,
    file: UploadedImageFile | undefined,
  ): Promise<StagedImageView> {
    const workspace = await this.requireWorkspace(caseId);
    // Never silently recreate a lost staging directory while any onboarding assets still exist.
    const available = await this.storage.storageAvailable();
    if (
      !available &&
      (canRecoverPublishedMenuImages(workspace) ||
        !(await canInitializeOnboardingStaging(this.prisma)))
    )
      fail(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
        'Image storage is unavailable. Verify the shared volume and try again.',
      );
    const createDirectory = !available;
    // Same MIME + signature + size rules as Staff product/category images (no SVG), then the dimensions.
    assertValidImageUpload(file);
    const dimensions = readImageDimensions(file.buffer, file.mimetype);
    if (!dimensions) {
      throw new BadRequestException({
        error: {
          code: 'IMAGE_UNREADABLE',
          message: 'The image could not be read. Upload a different file.',
        },
      });
    }
    if (
      dimensions.width > LIMITS.maxDimension ||
      dimensions.height > LIMITS.maxDimension
    ) {
      throw new BadRequestException({
        error: {
          code: 'IMAGE_DIMENSIONS_TOO_LARGE',
          message: `The image must be at most ${LIMITS.maxDimension}px on each side.`,
        },
      });
    }
    const id = randomUUID();
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const owner = await this.lockEditableCase(tx, caseId);
        const now = new Date();
        const used = await tx.onboardingCaseMenuImage.aggregate({
          where: { caseId, expiresAt: { gt: now } },
          _count: true,
          _sum: { sizeBytes: true },
        });
        // Reserve one bounded replacement slot for a published FAILED case, even if every old image uses the quota.
        // Resolving the lost image releases its row; an unused replacement can be explicitly deleted.
        const recoverySlot = canRecoverPublishedMenuImages(owner) ? 1 : 0;
        if (!createDirectory && !(await this.storage.storageAvailable()))
          fail(
            HttpStatus.SERVICE_UNAVAILABLE,
            'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
            'Image storage is unavailable. Try again.',
          );
        if (
          createDirectory &&
          (recoverySlot || !(await canInitializeOnboardingStaging(tx)))
        )
          fail(
            HttpStatus.SERVICE_UNAVAILABLE,
            'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
            'Image storage is unavailable. Verify the shared volume and try again.',
          );
        if (
          used._count >= LIMITS.maxImages + recoverySlot ||
          (used._sum.sizeBytes ?? 0) + file.size >
            LIMITS.maxTotalBytes + recoverySlot * MAX_IMAGE_BYTES
        ) {
          fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'ONBOARDING_MENU_IMAGE_QUOTA',
            'This case has reached its staged image limit. Remove unused images first.',
          );
        }
        await this.storage.beginWrite(id, createDirectory);
        await this.storage.write(
          id,
          file.mimetype,
          file.buffer,
          createDirectory,
        );
        const created = await tx.onboardingCaseMenuImage.create({
          data: {
            id,
            caseId,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            width: dimensions.width,
            height: dimensions.height,
            sha256,
            recoveryOnly: canRecoverPublishedMenuImages(owner),
            createdByAdminId: admin.adminId,
            expiresAt: new Date(now.getTime() + LIMITS.retentionMs),
          },
        });
        await this.audit.record(
          {
            admin,
            action: 'onboarding.menu_image_staged',
            details: { caseId, imageId: id, sizeBytes: file.size },
          },
          tx,
        );
        return created;
      });
      await this.storage.finishWrite(id);
      return toView(row);
    } catch (error) {
      // The response may be uncertain; retain the marker and bytes for manual reconciliation.
      this.logger.warn(
        'Menu image upload outcome uncertain; staging marker retained.',
      );
      throw error;
    }
  }

  async list(caseId: string) {
    const draft = await this.savedDraft(caseId);
    const published = !!(
      await this.prisma.onboardingCase.findUnique({
        where: { id: caseId },
        select: { menuPublishedAt: true },
      })
    )?.menuPublishedAt;
    const now = new Date();
    const rows = await this.prisma.onboardingCaseMenuImage.findMany({
      where: { caseId, ...(published ? {} : { expiresAt: { gt: now } }) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: LIMITS.maxImages + (published ? 1 : 0),
    });
    const slots = draft
      ? collectImageSlots(draft).filter((slot) => slot.image)
      : [];
    const pathsOf = (source: 'STAGED' | 'LIBRARY', imageId: string) =>
      slots
        .filter(
          (slot) =>
            slot.image?.source === source && slot.image.imageId === imageId,
        )
        .map((slot) => slot.path);

    const refs = new Map<string, number>();
    for (const slot of slots) {
      if (slot.image?.source === 'LIBRARY')
        refs.set(slot.image.imageId, slot.image.revision);
    }
    const library = await this.libraryStatuses(refs);
    return {
      limits: {
        maxBytes: MAX_IMAGE_BYTES,
        mimeTypes: ALLOWED_IMAGE_MIME_TYPES,
        maxDimension: LIMITS.maxDimension,
        maxImages: LIMITS.maxImages,
        maxTotalBytes: LIMITS.maxTotalBytes,
        retentionDays: LIMITS.retentionMs / (24 * 60 * 60_000),
      },
      staged: await Promise.all(
        rows.map(async (row) => ({
          ...toView(row),
          paths: pathsOf('STAGED', row.id),
          // Only meaningful (and only checked) once the menu is committed: the operator may then replace or omit it.
          ...(published ? { unavailable: await this.isUnavailable(row) } : {}),
        })),
      ),
      library: library.map((entry) => ({
        ...entry,
        paths: pathsOf('LIBRARY', entry.imageId),
      })),
    };
  }

  private async libraryStatuses(refs: Map<string, number>) {
    if (!refs.size) return [];
    const ids = [...refs.keys()];
    const [any, assignable] = await Promise.all([
      this.prisma.foodImageAsset.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, revision: true },
      }),
      this.prisma.foodImageAsset.findMany({
        where: { id: { in: ids }, ...eligible },
        select: { id: true, assetPath: true },
      }),
    ]);
    const known = new Map(any.map((row) => [row.id, row]));
    const usable = new Set(
      assignable
        .filter((row) => isFoodLibraryDeletionPath(row.assetPath))
        .map((row) => row.id),
    );
    return ids.map((imageId) => {
      const revision = refs.get(imageId)!;
      const row = known.get(imageId);
      if (!row || !usable.has(imageId)) {
        return { imageId, revision, status: 'UNAVAILABLE' as const };
      }
      return {
        imageId,
        revision,
        status:
          row.revision === revision
            ? ('AVAILABLE' as const)
            : ('REVISION_CHANGED' as const),
        currentRevision: row.revision,
        name: row.name,
        previewPath: libraryPreviewPath(imageId),
      };
    });
  }

  async preview(caseId: string, imageId: string) {
    if (!isUuid(caseId))
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    const existingCase = await this.prisma.onboardingCase.count({
      where: { id: caseId },
    });
    if (!existingCase)
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_CASE_NOT_FOUND',
        'Onboarding case not found.',
      );
    const row = isUuid(imageId)
      ? await this.prisma.onboardingCaseMenuImage.findFirst({
          where: { id: imageId, caseId, expiresAt: { gt: new Date() } },
        })
      : null;
    const buffer = row ? await this.storage.read(row.id, row.mimeType) : null;
    if (!row || !buffer) {
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_MENU_IMAGE_NOT_FOUND',
        'Image not found.',
      );
    }
    return { mimeType: row.mimeType, buffer };
  }

  async remove(admin: PlatformAdminPrincipal, caseId: string, imageId: string) {
    let removed: StagedRow | null = null;
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lockEditableCase(tx, caseId);
      if (!isUuid(imageId)) return;
      const image = await tx.onboardingCaseMenuImage.findFirst({
        where: { id: imageId, caseId },
      });
      if (!image) return;
      // A replacement can be referenced by the committed menu even though the old draft does not mention it.
      // Only an unused upload can be deleted here; referenced images require the guarded recovery action.
      if (row.menuPublishedAt) {
        const referenced = await this.referencedRows(tx, row.restaurantId, [
          image,
        ]);
        if (referenced.has(image.id))
          fail(
            HttpStatus.CONFLICT,
            'ONBOARDING_MENU_IMAGE_IN_USE',
            'This image is used by the published menu.',
          );
      }
      const saved = row.menuDraft
        ? sanitizeOnboardingMenuDraft(row.menuDraft)
        : null;
      const paths = saved?.ok
        ? collectImageSlots(saved.value)
            .filter(
              (slot) =>
                slot.image?.source === 'STAGED' &&
                slot.image.imageId === image.id,
            )
            .map((slot) => slot.path)
        : [];
      if (paths.length) {
        fail(
          HttpStatus.CONFLICT,
          'ONBOARDING_MENU_IMAGE_IN_USE',
          'This image is still used by the menu draft. Remove or replace it there first.',
          { details: { paths } },
        );
      }
      await tx.onboardingCaseMenuImage.delete({ where: { id: image.id } });
      await this.audit.record(
        {
          admin,
          action: 'onboarding.menu_image_removed',
          details: { caseId, imageId: image.id },
        },
        tx,
      );
      removed = image;
    });
    const gone = removed as StagedRow | null;
    if (gone)
      await this.storage.remove(gone.id, gone.mimeType).catch(() => undefined);
  }

  /** Both the private and the public copy fail verification (a missing file or one with other bytes). */
  private async isUnavailable(row: StagedRow): Promise<boolean> {
    const availability = await this.storage.availability(row);
    if (availability === 'error')
      fail(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ONBOARDING_MENU_IMAGE_STORAGE_UNAVAILABLE',
        'Image storage is unavailable. Try again.',
      );
    return availability === 'missing';
  }

  /**
   * Recovery AFTER publication (FAILED case, tenant exists, menu committed, `ONBOARDING_MENU_IMAGE_UNAVAILABLE`):
   * a staged image whose bytes are gone everywhere cannot be made public, so the retry could never reach READY. The
   * operator explicitly OMITs it (the products / categories that still reference it lose the image) or REPLACEs it
   * with another verified staged upload of the same case. Nothing else about the case or the committed menu changes.
   *
   * Compare-and-set per entity: only products / categories of THIS case's restaurant whose image still equals the
   * unavailable file are touched, so an image Staff set meanwhile is never overwritten. Same revision fence, case
   * lock and audit as every other onboarding action; the file work happens before / after the transaction.
   */
  async resolveUnavailable(
    admin: PlatformAdminPrincipal,
    caseId: string,
    imageId: string,
    input: {
      revision: number;
      action: 'OMIT' | 'REPLACE';
      replacementImageId?: string;
    },
  ): Promise<CaseOutcome<null>> {
    if (!isUuid(caseId)) return { outcome: 'notFound' };
    const notFound = () =>
      fail(
        HttpStatus.NOT_FOUND,
        'ONBOARDING_MENU_IMAGE_NOT_FOUND',
        'Image not found.',
      );
    if (!isUuid(imageId)) return notFound();
    const replacementId =
      input.action === 'REPLACE' ? input.replacementImageId : undefined;
    if (input.action === 'REPLACE' && !isUuid(replacementId ?? ''))
      fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID',
        'Choose an image uploaded to this case as the replacement.',
      );
    if (replacementId === imageId)
      fail(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID',
        'Choose a different image as the replacement.',
      );

    // Cheap early fence (a stale decision is refused before any file is read); the transaction re-checks it.
    const early = await this.prisma.onboardingCase.findUnique({
      where: { id: caseId },
      select: { revision: true },
    });
    if (!early) return { outcome: 'notFound' };
    if (early.revision !== input.revision)
      return { outcome: 'revisionConflict', currentRevision: early.revision };

    // File checks happen outside the transaction; the rows are re-read under the lock below.
    const target = await this.prisma.onboardingCaseMenuImage.findFirst({
      where: { id: imageId, caseId },
    });
    if (!target) return notFound();
    if (!(await this.isUnavailable(target)))
      fail(
        HttpStatus.CONFLICT,
        'ONBOARDING_MENU_IMAGE_AVAILABLE',
        'This image is still available. Retry provisioning instead.',
      );
    if (replacementId) {
      const replacement = await this.prisma.onboardingCaseMenuImage.findFirst({
        where: { id: replacementId, caseId, expiresAt: { gt: new Date() } },
      });
      if (!replacement || !(await this.storage.verify(replacement)))
        fail(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID',
          'The replacement image is not available. Upload it again.',
        );
    }

    const outcome = await this.prisma.$transaction(
      async (tx): Promise<CaseOutcome<null>> => {
        await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
        const row = await tx.onboardingCase.findUnique({
          where: { id: caseId },
          select: {
            status: true,
            mode: true,
            revision: true,
            restaurantId: true,
            restaurant: { select: { id: true, name: true } },
            restaurantProvisionedAt: true,
            menuPublishedAt: true,
            archivedAt: true,
            lastErrorCode: true,
          },
        });
        if (!row) return { outcome: 'notFound' };
        if (row.revision !== input.revision)
          return { outcome: 'revisionConflict', currentRevision: row.revision };
        if (!canRecoverPublishedMenuImages(row) || !row.restaurantId)
          return { outcome: 'notEditable', status: row.status as never };
        const image = await tx.onboardingCaseMenuImage.findFirst({
          where: { id: imageId, caseId },
        });
        if (!image) return notFound();
        const replacement = replacementId
          ? await tx.onboardingCaseMenuImage.findFirst({
              where: {
                id: replacementId,
                caseId,
                expiresAt: { gt: new Date() },
                // Only a fresh one-use upload made in FAILED recovery may be selected. An older staged row may
                // already have been public and be in a concurrent reference-check/unlink cleanup operation.
                recoveryOnly: true,
              },
            })
          : null;
        if (replacementId && !replacement)
          fail(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'ONBOARDING_MENU_IMAGE_REPLACEMENT_INVALID',
            'The replacement image is not available. Upload it again.',
          );
        if (replacement)
          await tx.onboardingCaseMenuImage.update({
            where: { id: replacement.id },
            data: { recoveryOnly: false },
          });
        const from = this.storage.publicPath(image.id, image.mimeType);
        const to = replacement
          ? this.storage.publicPath(replacement.id, replacement.mimeType)
          : null;
        const products = await tx.product.updateMany({
          where: {
            restaurantId: row.restaurantId,
            primaryImageAssetPath: from,
          },
          data: { primaryImageAssetPath: to },
        });
        const categories = await tx.category.updateMany({
          where: { restaurantId: row.restaurantId, imageAssetPath: from },
          data: { imageAssetPath: to },
        });
        await tx.onboardingCaseMenuImage.delete({ where: { id: image.id } });
        await tx.onboardingCase.update({
          where: { id: caseId },
          data: { revision: { increment: 1 }, updatedByAdminId: admin.adminId },
        });
        await this.audit.record(
          {
            admin,
            action: 'onboarding.menu_image_recovered',
            restaurant: row.restaurant,
            details: {
              caseId,
              imageId: image.id,
              action: input.action,
              ...(replacement ? { replacementImageId: replacement.id } : {}),
              products: products.count,
              categories: categories.count,
            },
          },
          tx,
        );
        return { outcome: 'ok', data: null };
      },
    );
    if (outcome.outcome === 'ok') {
      // The unavailable image's leftovers: a private file with other bytes and an unreferenced public file.
      await this.storage
        .remove(target.id, target.mimeType)
        .catch(() => undefined);
      await this.files
        .deleteImage(this.storage.publicPath(target.id, target.mimeType))
        .catch(() =>
          this.logger.warn('Unreferenced public image cleanup failed.'),
        );
    }
    return outcome;
  }

  // ------------------------------------------------------- draft reference checks

  /**
   * PATCH-time validation of a sanitized draft's image references against this case and the library, plus the
   * explicit-replacement rule. Throws a stable error; on success slides the expiry of the staged images in use.
   */
  async checkDraft(
    tx: Prisma.TransactionClient,
    caseId: string,
    draft: OnboardingMenuDraft,
    saved: OnboardingMenuDraft | null,
    confirmedReplacements: readonly string[],
  ): Promise<void> {
    const slots = collectImageSlots(draft).filter((slot) => slot.image);
    if (!slots.length) return;
    const now = new Date();
    const stagedIds = [
      ...new Set(
        slots.flatMap((s) =>
          s.image?.source === 'STAGED' ? [s.image.imageId] : [],
        ),
      ),
    ];
    const libraryIds = [
      ...new Set(
        slots.flatMap((s) =>
          s.image?.source === 'LIBRARY' ? [s.image.imageId] : [],
        ),
      ),
    ];
    // Prevent a selected library asset changing between validation and the draft commit.
    if (libraryIds.length) {
      await tx.$queryRaw`
        SELECT id FROM public.food_image_assets
        WHERE id IN (${Prisma.join(libraryIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR SHARE`;
    }
    const [stagedRows, libraryRows] = await Promise.all([
      stagedIds.length
        ? tx.onboardingCaseMenuImage.findMany({
            where: { caseId, id: { in: stagedIds }, expiresAt: { gt: now } },
            select: { id: true },
          })
        : [],
      libraryIds.length
        ? tx.foodImageAsset.findMany({
            where: { id: { in: libraryIds }, ...eligible },
            select: { id: true, revision: true, assetPath: true },
          })
        : [],
    ]);
    const stagedOk = new Set(stagedRows.map((row) => row.id));
    const library = new Map(
      libraryRows
        .filter((row) => isFoodLibraryDeletionPath(row.assetPath))
        .map((row) => [row.id, row.revision]),
    );
    const reasons: { path: string; reason: ImageRefReason }[] = [];
    for (const slot of slots) {
      const image = slot.image!;
      if (image.source === 'STAGED') {
        if (!stagedOk.has(image.imageId))
          reasons.push({ path: `${slot.path}.image`, reason: 'NOT_FOUND' });
      } else if (!library.has(image.imageId)) {
        reasons.push({
          path: `${slot.path}.image`,
          reason: 'LIBRARY_NOT_ELIGIBLE',
        });
      } else if (library.get(image.imageId) !== image.revision) {
        reasons.push({
          path: `${slot.path}.image`,
          reason: 'LIBRARY_REVISION_CHANGED',
        });
      }
    }
    if (reasons.length) {
      fail(
        HttpStatus.BAD_REQUEST,
        'ONBOARDING_MENU_IMAGE_INVALID',
        'Some menu images cannot be used.',
        {
          problems: reasons.map((entry) => entry.path),
          details: { reasons },
        },
      );
    }
    const keys = unconfirmedReplacements(saved, draft, confirmedReplacements);
    if (keys.length) {
      fail(
        HttpStatus.CONFLICT,
        'ONBOARDING_MENU_IMAGE_REPLACE_UNCONFIRMED',
        'Replacing an existing image needs explicit confirmation.',
        { details: { keys } },
      );
    }
    if (stagedIds.length) {
      await tx.onboardingCaseMenuImage.updateMany({
        where: { caseId, id: { in: stagedIds }, expiresAt: { gt: now } },
        data: { expiresAt: new Date(now.getTime() + LIMITS.retentionMs) },
      });
    }
  }

  // -------------------------------------------------------------- library views

  async suggestions(
    rows: {
      rowId: string;
      kind: 'PRODUCT' | 'CATEGORY';
      names: string[];
      descriptions?: string[];
      categoryNames?: string[];
    }[],
  ) {
    if (rows.length < 1 || rows.length > MAX_SUGGESTION_ROWS) {
      fail(
        HttpStatus.BAD_REQUEST,
        'ONBOARDING_INPUT_INVALID',
        'Invalid suggestion request.',
        { problems: ['rows'] },
      );
    }
    const result = await this.matching.suggestRows(
      rows.map((row) => ({
        rowId: row.rowId,
        context: {
          kind: row.kind,
          names: row.names,
          descriptions: row.descriptions ?? [],
          categoryNames:
            row.kind === 'PRODUCT' ? (row.categoryNames ?? []) : [],
        },
      })),
    );
    const ids = [
      ...new Set(result.flatMap((row) => row.candidates.map((c) => c.imageId))),
    ];
    const names = new Map(
      ids.length
        ? (
            await this.prisma.foodImageAsset.findMany({
              where: { id: { in: ids } },
              select: { id: true, name: true },
            })
          ).map((row) => [row.id, row.name])
        : [],
    );
    return {
      rows: result.map((row) => ({
        rowId: row.rowId,
        candidates: row.candidates.map((candidate) => ({
          imageId: candidate.imageId,
          revision: candidate.expectedRevision,
          name: names.get(candidate.imageId) ?? '',
          previewPath: libraryPreviewPath(candidate.imageId),
        })),
      })),
    };
  }

  async browseLibrary(input: {
    query?: string;
    limit: number;
    offset: number;
  }) {
    const query = input.query?.trim();
    const where: Prisma.FoodImageAssetWhereInput = {
      ...eligible,
      ...(query
        ? {
            OR: (['name', 'nameAr', 'nameEn', 'nameIt'] as const).map(
              (field) => ({
                [field]: { contains: query, mode: 'insensitive' as const },
              }),
            ),
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.foodImageAsset.count({ where }),
      this.prisma.foodImageAsset.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: input.offset,
        take: input.limit,
        select: { id: true, name: true, revision: true, assetPath: true },
      }),
    ]);
    return {
      total,
      items: rows
        .filter((row) => isFoodLibraryDeletionPath(row.assetPath))
        .map((row) => ({
          imageId: row.id,
          revision: row.revision,
          name: row.name,
          previewPath: libraryPreviewPath(row.id),
        })),
    };
  }

  // ------------------------------------------------------------------- publish

  /**
   * Called by the menu writer INSIDE its transaction, before anything is written. Every staged reference must
   * still exist, belong to this case, be unexpired and have intact bytes; every library reference must still be
   * eligible at exactly the revision the operator chose (its row is share-locked until the publication commits,
   * so it cannot be archived, changed or deleted underneath the write) with intact bytes. A draft-only selection
   * is deliberately NOT protected earlier: it is revalidated here and refused, never silently substituted.
   */
  async resolveForPublish(
    tx: Prisma.TransactionClient,
    caseId: string,
    draft: OnboardingMenuDraft,
    now = new Date(),
  ): Promise<PublishImages> {
    const slots = collectImageSlots(draft).filter((slot) => slot.image);
    if (!slots.length)
      return { ok: true, staged: new Map(), library: new Map() };
    const stagedIds = [
      ...new Set(
        slots.flatMap((s) =>
          s.image?.source === 'STAGED' ? [s.image.imageId] : [],
        ),
      ),
    ];
    const libraryIds = [
      ...new Set(
        slots.flatMap((s) =>
          s.image?.source === 'LIBRARY' ? [s.image.imageId] : [],
        ),
      ),
    ].sort();

    const stagedRows = stagedIds.length
      ? await tx.onboardingCaseMenuImage.findMany({
          where: { caseId, id: { in: stagedIds }, expiresAt: { gt: now } },
        })
      : [];
    let libraryRows: {
      id: string;
      revision: number;
      assetPath: string;
      mimeType: string;
      sizeBytes: number;
      sha256: string;
    }[] = [];
    if (libraryIds.length) {
      await tx.$queryRaw`
        SELECT id FROM public.food_image_assets
        WHERE id IN (${Prisma.join(libraryIds.map((id) => Prisma.sql`${id}::uuid`))})
        ORDER BY id FOR SHARE`;
      libraryRows = await tx.foodImageAsset.findMany({
        where: { id: { in: libraryIds }, ...eligible },
        select: {
          id: true,
          revision: true,
          assetPath: true,
          mimeType: true,
          sizeBytes: true,
          sha256: true,
        },
      });
      libraryRows = libraryRows.filter((row) =>
        isFoodLibraryDeletionPath(row.assetPath),
      );
    }
    const stagedById = new Map(stagedRows.map((row) => [row.id, row]));
    const libraryById = new Map(libraryRows.map((row) => [row.id, row]));
    const healthy = await this.verifyBytes([
      ...stagedRows.map((row) => ({
        key: `S:${row.id}`,
        check: () => this.storage.verify(row),
      })),
      ...libraryRows.map((row) => ({
        key: `L:${row.id}`,
        check: () => this.files.verifyImageIntegrity(row),
      })),
    ]);

    const problems: string[] = [];
    const staged = new Map<string, StagedRow>();
    const library = new Map<string, { assetPath: string; revision: number }>();
    for (const slot of slots) {
      const image = slot.image!;
      if (image.source === 'STAGED') {
        const row = stagedById.get(image.imageId);
        if (!row || !healthy.has(`S:${row.id}`))
          problems.push(`${slot.path}.image`);
        else staged.set(slot.path, row);
      } else {
        const row = libraryById.get(image.imageId);
        if (
          !row ||
          row.revision !== image.revision ||
          !healthy.has(`L:${row.id}`)
        ) {
          problems.push(`${slot.path}.image`);
        } else {
          library.set(slot.path, {
            assetPath: row.assetPath,
            revision: row.revision,
          });
        }
      }
    }
    return problems.length
      ? { ok: false, problems: problems.slice(0, 50) }
      : { ok: true, staged, library };
  }

  /** Bounded concurrent file verification (each file is at most MAX_IMAGE_BYTES). */
  private async verifyBytes(
    checks: { key: string; check: () => Promise<boolean> }[],
  ) {
    const good = new Set<string>();
    for (let i = 0; i < checks.length; i += 4) {
      await Promise.all(
        checks.slice(i, i + 4).map(async ({ key, check }) => {
          if (await check().catch(() => false)) good.add(key);
        }),
      );
    }
    return good;
  }

  /** Reserve deterministic paths in the menu transaction without exposing private bytes. */
  pathsForPublish(staged: Map<string, StagedRow>): Map<string, string> {
    return new Map(
      [...staged].map(([slot, row]) => [
        slot,
        this.storage.publicPath(row.id, row.mimeType),
      ]),
    );
  }

  /**
   * The staged rows of a published case that the restaurant's products / categories still reference, with their
   * references locked (`FOR UPDATE`, ordered by id) so a Staff replacement or removal cannot interleave with the
   * decision. Pure database work: the callers do all file I/O OUTSIDE the transaction.
   */
  private async referencedRows(
    tx: Prisma.TransactionClient,
    restaurantId: string | null,
    rows: StagedRow[],
  ) {
    const referenced = new Set<string>();
    if (!restaurantId) return referenced;
    for (const row of rows) {
      const path = this.storage.publicPath(row.id, row.mimeType);
      const products = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM products WHERE restaurant_id = ${restaurantId}::uuid
        AND primary_image_asset_path = ${path} ORDER BY id FOR UPDATE`;
      const categories = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM categories WHERE restaurant_id = ${restaurantId}::uuid
        AND image_asset_path = ${path} ORDER BY id FOR UPDATE`;
      if (products.length || categories.length) referenced.add(row.id);
    }
    return referenced;
  }

  /**
   * Complete committed publication; a crash leaves rows for an idempotent retry. Publish-then-confirm, with NO file
   * I/O inside a transaction (a write that outlives the transaction timeout used to be able to publish a file after
   * Staff had replaced the image, leaving an orphan under `/media` that nothing swept):
   *
   *  1. short transaction: which staged rows does the restaurant still reference?
   *  2. outside any lock: promote exactly those (verified hard link into the public directory);
   *  3. short transaction: re-check the references under their locks. A row the restaurant no longer references
   *     (Staff replaced / removed the image meanwhile, or an earlier interrupted run promoted it) has its public file
   *     retired after the commit; every row is then deleted.
   *
   * Step 3 always runs after step 2 completed. A crash between the two leaves the rows, so the next retry / sweep
   * repeats the decision and retires any such file. An unreferenced staged upload is never made public.
   */
  async finalizePublished(caseId: string): Promise<number> {
    const plan = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
        const current = await tx.onboardingCase.findUnique({
          where: { id: caseId },
          select: { menuPublishedAt: true, restaurantId: true },
        });
        if (!current?.menuPublishedAt)
          throw new Error('Published onboarding case unavailable.');
        const rows = await tx.onboardingCaseMenuImage.findMany({
          where: { caseId },
          orderBy: { id: 'asc' },
        });
        return {
          rows,
          referenced: await this.referencedRows(tx, current.restaurantId, rows),
        };
      },
      { timeout: 45_000 },
    );
    for (const row of plan.rows)
      if (plan.referenced.has(row.id)) await this.storage.promote(row);

    const { removed, unreferenced, pending } = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
        const current = await tx.onboardingCase.findUnique({
          where: { id: caseId },
          select: { menuPublishedAt: true, restaurantId: true },
        });
        if (!current?.menuPublishedAt)
          throw new Error('Published onboarding case unavailable.');
        const known = new Set(plan.rows.map((row) => row.id));
        // Re-read ALL rows, including uploads made after the plan. A newly referenced upload must fence readiness.
        const rows = await tx.onboardingCaseMenuImage.findMany({
          where: { caseId },
          orderBy: { id: 'asc' },
        });
        const referenced = await this.referencedRows(
          tx,
          current.restaurantId,
          rows,
        );
        // Recovery can attach a replacement after the plan was read. Never remove a newly referenced row before
        // this run has actually promoted it; leave it for the next retry/sweep.
        const writes = await Promise.all(
          rows.map((row) => this.storage.isWritePending(row.id)),
        );
        const removable = rows.filter(
          (row, index) =>
            !writes[index] &&
            known.has(row.id) &&
            (!referenced.has(row.id) || plan.referenced.has(row.id)),
        );
        if (removable.length)
          await tx.onboardingCaseMenuImage.deleteMany({
            where: { caseId, id: { in: removable.map((row) => row.id) } },
          });
        return {
          removed: removable,
          unreferenced: removable.filter((row) => !referenced.has(row.id)),
          pending: rows.some(
            (row, index) =>
              writes[index] ||
              (referenced.has(row.id) && !plan.referenced.has(row.id)),
          ),
        };
      },
      { timeout: 45_000 },
    );
    // `deleteImage` refuses while any tenant row still references the file, so this can never remove a live image.
    for (const row of unreferenced)
      await this.files
        .deleteImage(this.storage.publicPath(row.id, row.mimeType))
        .catch(() =>
          this.logger.warn('Unreferenced public image cleanup failed.'),
        );
    for (const row of removed)
      await this.storage
        .remove(row.id, row.mimeType)
        .catch(() => this.logger.warn('Staged image file cleanup failed.'));
    if (pending)
      throw new Error(
        'Menu image references changed during publication. Retry.',
      );
    return removed.length;
  }

  // ------------------------------------------------------------------- cleanup

  /**
   * Expired images; images of published, cancelled or delivered cases; images the saved draft no longer
   * references after 24 h; and orphan files without a row (after a grace period for in-flight uploads).
   */
  async sweep(now = new Date()): Promise<{ rows: number; files: number }> {
    await this.storage.sweepPublicationReceipts();
    const unreferencedBefore = new Date(now.getTime() - LIMITS.unreferencedMs);
    const pending = await this.prisma.$queryRaw<{ caseId: string }[]>`
      SELECT DISTINCT i.case_id AS "caseId" FROM onboarding_case_menu_images i
      JOIN onboarding_cases c ON c.id = i.case_id
      WHERE c.menu_published_at IS NOT NULL
        AND NOT (c.status = 'FAILED' AND c.last_error_code = 'ONBOARDING_MENU_IMAGE_UNAVAILABLE')`;
    let recoveredRows = 0;
    for (const { caseId } of pending) {
      recoveredRows += await this.finalizePublished(caseId).catch(() => {
        this.logger.warn('Published menu image recovery failed.');
        return 0;
      });
    }
    const expired = await this.prisma.onboardingCaseMenuImage.findMany({
      where: { expiresAt: { lte: now } },
    });
    const finished = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM onboarding_case_menu_images i
      JOIN onboarding_cases c ON c.id = i.case_id
      WHERE c.status IN ('CANCELLED', 'DELIVERED') OR c.menu_published_at IS NOT NULL
      LIMIT 1000`;
    const unreferenced = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT i.id FROM onboarding_case_menu_images i
      JOIN onboarding_cases c ON c.id = i.case_id
      WHERE i.created_at < ${unreferencedBefore}
        AND (c.menu_draft IS NULL OR strpos(c.menu_draft::text, i.id::text) = 0)
      LIMIT 1000`;
    const ids = new Set([...finished, ...unreferenced].map((row) => row.id));
    const rows = [
      ...expired,
      ...(ids.size
        ? await this.prisma.onboardingCaseMenuImage.findMany({
            where: { id: { in: [...ids] } },
          })
        : []),
    ];
    const unique = [...new Map(rows.map((row) => [row.id, row])).values()];
    const byCase = new Map<string, string[]>();
    for (const row of unique) {
      const ids = byCase.get(row.caseId) ?? [];
      ids.push(row.id);
      byCase.set(row.caseId, ids);
    }
    let removedRows = recoveredRows;
    for (const [caseId, candidateIds] of byCase) {
      // Candidates are only a hint: PATCH or publication may have changed the case since the scan.
      const removed = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${caseId}::uuid FOR UPDATE`;
        const current = await tx.onboardingCase.findUnique({
          where: { id: caseId },
          select: { status: true, menuPublishedAt: true, menuDraft: true },
        });
        if (!current) return [];
        const draft = current.menuDraft
          ? sanitizeOnboardingMenuDraft(current.menuDraft)
          : null;
        // A malformed stored draft must not cause a referenced image to be deleted.
        const referenced = new Set(
          draft?.ok
            ? collectImageSlots(draft.value).flatMap((slot) =>
                slot.image?.source === 'STAGED' ? [slot.image.imageId] : [],
              )
            : [],
        );
        const candidates = await tx.onboardingCaseMenuImage.findMany({
          where: { caseId, id: { in: candidateIds } },
        });
        const pending = await Promise.all(
          candidates.map((image) => this.storage.isWritePending(image.id)),
        );
        const deletable = candidates.filter(
          (image, index) =>
            !pending[index] &&
            !current.menuPublishedAt &&
            (image.expiresAt <= now ||
              current.status === 'CANCELLED' ||
              current.status === 'DELIVERED' ||
              (image.createdAt < unreferencedBefore &&
                (!current.menuDraft || draft?.ok) &&
                !referenced.has(image.id))),
        );
        if (deletable.length)
          await tx.onboardingCaseMenuImage.deleteMany({
            where: { caseId, id: { in: deletable.map((image) => image.id) } },
          });
        return deletable;
      });
      removedRows += removed.length;
      for (const image of removed)
        await this.storage
          .remove(image.id, image.mimeType)
          .catch(() => this.logger.warn('Staged image file cleanup failed.'));
    }

    const known = new Set(
      (
        await this.prisma.onboardingCaseMenuImage.findMany({
          select: { id: true },
        })
      ).map((row) => row.id),
    );
    let files = 0;
    for (const file of await this.storage.listFiles()) {
      const id = file.name.slice(0, 36);
      if (
        known.has(id) ||
        now.getTime() - file.modifiedMs < ORPHAN_FILE_GRACE_MS
      )
        continue;
      if (await this.storage.isWritePending(id)) continue;
      // Re-check right before unlinking: an upload may have committed its row meanwhile.
      const [menuOwner, brandingOwner] = await Promise.all([
        this.prisma.onboardingCaseMenuImage.count({ where: { id } }),
        this.prisma.onboardingCaseAsset.count({
          where: { id, filesCleanedAt: null },
        }),
      ]);
      if (menuOwner || brandingOwner) continue;
      await this.storage.removeFile(file.name).catch(() => undefined);
      files += 1;
    }
    return { rows: removedRows, files };
  }
}
