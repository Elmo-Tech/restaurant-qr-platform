import {
  HttpStatus,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { UploadedImageFile } from '../../storage/uploaded-image-file';
import { PlatformAuditService } from '../platform-audit.service';
import type { PlatformAdminPrincipal } from '../platform-auth.service';
import {
  BRANDING_ERROR,
  BRANDING_MARKER_RETENTION_MS,
  BRANDING_ORPHAN_GRACE_MS,
  BRANDING_RETENTION_MS,
  isStagedExpired,
  isStagingTempFile,
  finalAssetPath,
  parseStagingFileName,
  validateBrandingUpload,
  type BrandingKind,
  type DiscardReason,
} from './onboarding-branding';
import { OnboardingBrandingStorage } from './onboarding-branding-storage';
import { canInitializeOnboardingStaging } from './onboarding-staging-guard';
import {
  OnboardingCasesService,
  type CaseOutcome,
  type OnboardingCaseView,
} from './onboarding-cases.service';
import { isUuid } from './onboarding-details';
import { onboardingError } from './onboarding-provisioning.service';
import { canRecoverBranding, isEditable } from './onboarding-transitions';

const CLEANUP_INTERVAL_MS = 60 * 60_000;
const CLEANUP_BATCH = 200;

type Asset = Prisma.OnboardingCaseAssetGetPayload<object>;

async function lockCase(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM onboarding_cases WHERE id = ${id}::uuid FOR UPDATE`;
  return tx.onboardingCase.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      mode: true,
      revision: true,
      restaurantId: true,
      restaurant: { select: { id: true, name: true } },
      restaurantProvisionedAt: true,
      provisioningKey: true,
      archivedAt: true,
      lastErrorCode: true,
    },
  });
}

const isBranded = (mode: string | null) => mode === 'REAL' || mode === 'TRIAL';

const notFound = () =>
  onboardingError(
    HttpStatus.NOT_FOUND,
    BRANDING_ERROR.notFound,
    'There is no branding image of this kind on the case.',
  );

/**
 * Onboarding V2 branding: stages a logo / cover on a case BEFORE the restaurant exists, serves the staged bytes
 * to the console (authenticated preview only), attaches them to the new restaurant during provisioning and cleans
 * up. Concurrency follows the existing onboarding rules: the case row lock + revision, audit in the same
 * transaction, no file bytes or paths in the audit.
 *
 * Files are not transactional, so the database row is the source of truth and every file operation is
 * idempotent: a leftover file is always reachable from a row (DISCARDED / ATTACHED with `files_cleaned_at` empty)
 * or, when no row survives, by the directory sweep.
 */
@Injectable()
export class OnboardingBrandingService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer?: NodeJS.Timeout;
  private readonly logger = new Logger(OnboardingBrandingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cases: OnboardingCasesService,
    private readonly audit: PlatformAuditService,
    private readonly storage: OnboardingBrandingStorage,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const sweep = () =>
      void this.cleanup().catch(() =>
        this.logger.warn('Onboarding branding cleanup failed.'),
      );
    sweep();
    this.timer = setInterval(sweep, CLEANUP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  // ------------------------------------------------------------------ console actions

  /** Stages (or atomically replaces) the logo / cover. The client file name and any path are never read. */
  async stage(
    admin: PlatformAdminPrincipal,
    id: string,
    kind: BrandingKind,
    revision: number,
    file: UploadedImageFile | undefined,
  ): Promise<CaseOutcome<OnboardingCaseView>> {
    if (!isUuid(id)) return { outcome: 'notFound' };
    const meta = await validateBrandingUpload(kind, file);
    const buffer = (file as UploadedImageFile).buffer;
    const { refused: early, createDirectory } = await this.refusal(
      id,
      revision,
    );
    if (early) return early;
    const attachedCheck = await this.attachedAvailability(id, kind);

    const assetId = randomUUID();
    await this.storage.beginWrite(assetId, createDirectory);
    try {
      await this.storage.writeStaged(
        assetId,
        meta.mimeType,
        buffer,
        createDirectory,
      );
    } catch (error) {
      await this.storage.finishWrite(assetId).catch(() => undefined);
      throw error;
    }
    let replaced: Asset | null = null;
    let outcome: CaseOutcome<null>;
    try {
      const result = await this.prisma.$transaction(
        async (tx): Promise<CaseOutcome<Asset | null>> => {
          const row = await lockCase(tx, id);
          const refused = this.refused(row, revision);
          if (refused) return refused;
          const [{ now }] = await tx.$queryRaw<
            { now: Date }[]
          >`SELECT clock_timestamp() AS now`;
          const active = await tx.onboardingCaseAsset.findFirst({
            where: { caseId: id, kind, status: { in: ['STAGED', 'ATTACHED'] } },
          });
          const recovering = canRecoverBranding(row!);
          // Recovery repairs an image that exists; it never adds new branding to a failed case.
          if (recovering && !active)
            return { outcome: 'notEditable', status: row!.status };
          let attachedCleared = false;
          // An attached asset belongs to a restaurant: it is only ever retired by recovery, and only when its bytes
          // are unavailable everywhere (see retireUnavailableAttached).
          if (active?.status === 'ATTACHED') {
            if (!recovering)
              return { outcome: 'invalidTransition', status: row!.status };
            attachedCleared = await this.retireUnavailableAttached(
              tx,
              row!,
              active,
              attachedCheck,
              'REPLACED',
              now,
            );
          } else if (active)
            await tx.onboardingCaseAsset.update({
              where: { id: active.id },
              data: {
                status: 'DISCARDED',
                discardedAt: now,
                discardReason: 'REPLACED',
              },
            });
          await tx.onboardingCaseAsset.create({
            data: {
              id: assetId,
              caseId: id,
              kind,
              contentType: meta.mimeType,
              sizeBytes: meta.bytes,
              width: meta.width,
              height: meta.height,
              sha256: meta.sha256,
              stagedByAdminId: admin.adminId,
              stagedAt: now,
              expiresAt: new Date(now.getTime() + BRANDING_RETENTION_MS),
            },
          });
          // A fresh upload supersedes an old "expired" marker of the same kind.
          await tx.onboardingCaseAsset.updateMany({
            where: {
              caseId: id,
              kind,
              status: 'DISCARDED',
              discardReason: 'EXPIRED',
              filesCleanedAt: { not: null },
            },
            data: { discardReason: 'REPLACED' },
          });
          await tx.onboardingCase.update({
            where: { id },
            data: {
              updatedByAdminId: admin.adminId,
              revision: { increment: 1 },
            },
          });
          await this.audit.record(
            {
              admin,
              action: 'onboarding.branding_staged',
              restaurant: row!.restaurant,
              details: {
                caseId: id,
                kind,
                contentType: meta.mimeType,
                bytes: meta.bytes,
                width: meta.width,
                height: meta.height,
                replaced: !!active,
                ...(recovering ? { recovery: true, attachedCleared } : {}),
              },
            },
            tx,
          );
          return { outcome: 'ok', data: active };
        },
      );
      outcome =
        result.outcome === 'ok' ? { outcome: 'ok', data: null } : result;
      if (result.outcome === 'ok') replaced = result.data;
    } catch (error) {
      // The response may be uncertain; retain the marker and bytes for manual reconciliation.
      this.logger.warn(
        'Branding upload outcome uncertain; staging marker retained.',
      );
      throw error;
    }
    if (outcome.outcome !== 'ok') {
      await this.storage
        .removeStaged(assetId, meta.mimeType)
        .catch(() => undefined);
      await this.storage.finishWrite(assetId);
      return outcome;
    }
    await this.storage.finishWrite(assetId);
    if (replaced) await this.cleanupRow(replaced);
    return this.cases.get(id);
  }

  /** Removes the staged asset (or acknowledges an expired one). The file is cleaned after the commit. */
  async remove(
    admin: PlatformAdminPrincipal,
    id: string,
    kind: BrandingKind,
    revision: number,
  ): Promise<CaseOutcome<OnboardingCaseView>> {
    if (!isUuid(id)) return { outcome: 'notFound' };
    const { refused: early } = await this.refusal(id, revision);
    if (early) return early;
    const attachedCheck = await this.attachedAvailability(id, kind);
    const discarded: { row: Asset | null } = { row: null };
    const result = await this.prisma.$transaction(
      async (tx): Promise<CaseOutcome<null>> => {
        const row = await lockCase(tx, id);
        const refused = this.refused(row, revision);
        if (refused) return refused;
        const active = await tx.onboardingCaseAsset.findFirst({
          where: { caseId: id, kind, status: { in: ['STAGED', 'ATTACHED'] } },
        });
        const recovering = canRecoverBranding(row!);
        let attachedCleared = false;
        if (active?.status === 'ATTACHED') {
          if (!recovering)
            return { outcome: 'invalidTransition', status: row!.status };
          // Omission of an unavailable attached image: the case row and the audit record the decision.
          attachedCleared = await this.retireUnavailableAttached(
            tx,
            row!,
            active,
            attachedCheck,
            'REMOVED',
            new Date(),
          );
          discarded.row = await tx.onboardingCaseAsset.findUniqueOrThrow({
            where: { id: active.id },
          });
        }
        const marker = active
          ? null
          : await tx.onboardingCaseAsset.findFirst({
              where: {
                caseId: id,
                kind,
                status: 'DISCARDED',
                discardReason: 'EXPIRED',
              },
            });
        const target = active ?? marker;
        if (!target) return notFound();
        const now = new Date();
        if (active?.status !== 'ATTACHED')
          discarded.row = await tx.onboardingCaseAsset.update({
            where: { id: target.id },
            data: marker
              ? { discardReason: 'REMOVED' }
              : {
                  status: 'DISCARDED',
                  discardedAt: now,
                  discardReason: 'REMOVED',
                },
          });
        await tx.onboardingCase.update({
          where: { id },
          data: {
            updatedByAdminId: admin.adminId,
            revision: { increment: 1 },
          },
        });
        await this.audit.record(
          {
            admin,
            action: 'onboarding.branding_removed',
            restaurant: row!.restaurant,
            details: {
              caseId: id,
              kind,
              expiredMarker: !!marker,
              ...(recovering ? { recovery: true, attachedCleared } : {}),
            },
          },
          tx,
        );
        return { outcome: 'ok', data: null };
      },
    );
    if (result.outcome !== 'ok') return result;
    if (discarded.row) await this.cleanupRow(discarded.row);
    return this.cases.get(id);
  }

  /** The staged (or, after the attach step, the attached) bytes for the authenticated console preview. */
  async preview(
    id: string,
    kind: BrandingKind,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    if (!isUuid(id)) return notFound();
    const row = await this.prisma.onboardingCase.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        restaurantId: true,
        restaurantProvisionedAt: true,
      },
    });
    if (!row) return notFound();
    const asset = await this.prisma.onboardingCaseAsset.findFirst({
      where: { caseId: id, kind, status: { in: ['STAGED', 'ATTACHED'] } },
    });
    if (
      !asset ||
      isStagedExpired(
        asset,
        {
          status: row.status,
          provisioned: !!row.restaurantProvisionedAt || !!row.restaurantId,
        },
        new Date(),
      )
    )
      return notFound();
    const read =
      asset.status === 'ATTACHED'
        ? await this.storage.readFinal(
            asset.id,
            asset.contentType,
            asset.sizeBytes,
            asset.sha256,
          )
        : await this.storage.readStaged(
            asset.id,
            asset.contentType,
            asset.sizeBytes,
            asset.sha256,
          );
    if (read.kind === 'missing') return notFound();
    if (read.kind === 'error')
      return onboardingError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ONBOARDING_BRANDING_UNAVAILABLE',
        'The image could not be read. Try again.',
      );
    return { buffer: read.buffer, contentType: asset.contentType };
  }

  // ------------------------------------------------------------------ provisioning

  /**
   * The idempotent ATTACH step of the provisioning saga (restaurant already created, case in MENU_SETUP).
   * Commit the restaurant path and ATTACHED checkpoint together before publishing any bytes. A retry or sweep
   * finishes publishing a committed attach from the private recovery copy. READY waits for publication; a crash
   * between commit and publication can temporarily leave a missing image, never publicly expose a staged one.
   * Throws on failure so the saga records ONBOARDING_BRANDING_ATTACH_FAILED and can resume.
   */
  async attach(id: string, key: string, actor: PlatformAdminPrincipal) {
    const row = await this.prisma.onboardingCase.findUnique({
      where: { id },
      select: {
        mode: true,
        restaurantId: true,
        restaurantProvisionedAt: true,
        provisioningKey: true,
      },
    });
    if (
      !row ||
      row.provisioningKey !== key ||
      !row.restaurantId ||
      !isBranded(row.mode)
    )
      return;
    const assets = await this.prisma.onboardingCaseAsset.findMany({
      where: { caseId: id, status: { in: ['STAGED', 'ATTACHED'] } },
      orderBy: { kind: 'asc' },
    });
    // An ATTACHED row may still need its public file after a crash following the commit.
    const decidedAt = row.restaurantProvisionedAt ?? new Date();
    for (const asset of assets) {
      if (asset.status === 'STAGED')
        await this.attachOne(actor, id, key, asset, decidedAt);
      else await this.finishAttached(asset);
    }
    await this.cleanupCase(id);
  }

  private async attachOne(
    admin: PlatformAdminPrincipal,
    id: string,
    key: string,
    asset: Asset,
    decidedAt: Date,
  ) {
    if (asset.expiresAt <= decidedAt) {
      await this.settleWithoutFile(admin, id, asset.id, 'EXPIRED');
      return;
    }
    const read = await this.storage.readStaged(
      asset.id,
      asset.contentType,
      asset.sizeBytes,
      asset.sha256,
    );
    if (read.kind !== 'ok') {
      // Another runner may have attached and cleaned the file since our initial read.
      const fresh = await this.prisma.$transaction(async (tx) => {
        await lockCase(tx, id);
        return tx.onboardingCaseAsset.findUnique({ where: { id: asset.id } });
      });
      if (fresh?.status === 'STAGED')
        throw new Error('Staged branding unreadable or missing.');
      if (fresh?.status === 'ATTACHED') await this.finishAttached(fresh);
      return;
    }
    const assetPath = finalAssetPath(asset.id, asset.contentType);
    if (!assetPath) throw new Error('Invalid staged asset identity.');
    const outcome = await this.prisma.$transaction(async (tx) => {
      const current = await lockCase(tx, id);
      if (
        !current ||
        current.provisioningKey !== key ||
        current.status !== 'MENU_SETUP' ||
        !current.restaurantId
      )
        return 'SKIPPED' as const;
      const [fresh] = await tx.$queryRaw<
        { status: string }[]
      >`SELECT status::text FROM onboarding_case_assets WHERE id = ${asset.id}::uuid FOR UPDATE`;
      if (fresh?.status !== 'STAGED') return 'SKIPPED' as const;
      await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${current.restaurantId}::uuid FOR UPDATE`;
      const restaurant = await tx.restaurant.findUnique({
        where: { id: current.restaurantId },
        select: {
          id: true,
          name: true,
          logoAssetPath: true,
          coverAssetPath: true,
        },
      });
      if (!restaurant) return 'SKIPPED' as const;
      const existing =
        asset.kind === 'LOGO'
          ? restaurant.logoAssetPath
          : restaurant.coverAssetPath;
      const now = new Date();
      // Never overwrite a value the owner / Staff has since set.
      const applied = !existing;
      if (applied) {
        await tx.restaurant.update({
          where: { id: restaurant.id },
          data:
            asset.kind === 'LOGO'
              ? { logoAssetPath: assetPath }
              : { coverAssetPath: assetPath },
        });
        await tx.onboardingCaseAsset.update({
          where: { id: asset.id },
          data: {
            status: 'ATTACHED',
            attachedAt: now,
            attachedRestaurantId: restaurant.id,
          },
        });
      } else {
        await tx.onboardingCaseAsset.update({
          where: { id: asset.id },
          data: {
            status: 'DISCARDED',
            discardedAt: now,
            discardReason: 'OWNER_VALUE_EXISTS',
          },
        });
      }
      await this.audit.record(
        {
          admin,
          action: 'onboarding.branding_attached',
          restaurant: { id: restaurant.id, name: restaurant.name },
          details: {
            caseId: id,
            kind: asset.kind,
            outcome: applied ? 'APPLIED' : 'OWNER_VALUE_EXISTS',
          },
        },
        tx,
      );
      return applied ? ('APPLIED' as const) : ('OWNER_VALUE_EXISTS' as const);
    });
    if (outcome === 'APPLIED' || outcome === 'SKIPPED') {
      const fresh = await this.prisma.onboardingCaseAsset.findUnique({
        where: { id: asset.id },
      });
      if (fresh?.status === 'ATTACHED') await this.finishAttached(fresh);
    }
  }

  /** Records a staged asset that expired before restaurant provisioning, once, under the lock. */
  private async settleWithoutFile(
    admin: PlatformAdminPrincipal,
    id: string,
    assetId: string,
    reason: Extract<DiscardReason, 'EXPIRED'>,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const current = await lockCase(tx, id);
      if (!current) return;
      const changed = await tx.onboardingCaseAsset.updateMany({
        where: { id: assetId, status: 'STAGED' },
        data: {
          status: 'DISCARDED',
          discardedAt: new Date(),
          discardReason: reason,
        },
      });
      if (changed.count === 1)
        await this.audit.record(
          {
            admin,
            action: 'onboarding.branding_attached',
            restaurant: current.restaurant,
            details: { caseId: id, outcome: reason },
          },
          tx,
        );
    });
  }

  // ------------------------------------------------------------------ cleanup

  /**
   * Decides, under the case and restaurant row locks, whether a committed ATTACHED asset is still the file the
   * restaurant references. The transaction contains NO file I/O: a stalled disk can therefore never outlive the lock
   * it was meant to hold (the previous design copied the file inside the transaction, so a write finishing after the
   * Prisma timeout could publish a file after Staff had replaced the logo, leaving an orphan nobody swept).
   */
  private async publicationState(assetId: string, caseId: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await lockCase(tx, caseId);
      if (!current) return null;
      const fresh = await tx.onboardingCaseAsset.findUnique({
        where: { id: assetId },
      });
      if (!fresh || fresh.status !== 'ATTACHED') return null;
      const path = finalAssetPath(fresh.id, fresh.contentType);
      if (!path) throw new Error('Invalid attached asset identity.');
      let referenced = false;
      if (fresh.attachedRestaurantId) {
        await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${fresh.attachedRestaurantId}::uuid FOR UPDATE`;
        const restaurant = await tx.restaurant.findUnique({
          where: { id: fresh.attachedRestaurantId },
          select: { logoAssetPath: true, coverAssetPath: true },
        });
        referenced =
          (fresh.kind === 'LOGO'
            ? restaurant?.logoAssetPath
            : restaurant?.coverAssetPath) === path;
      }
      return { row: fresh, referenced };
    });
  }

  /**
   * Finish a committed attach: make the public file exist, verified, exactly while the restaurant references it,
   * and remove it again when it does not. Publish-then-confirm:
   *
   *  1. short transaction: still referenced?  no -> retire the file (nothing is published);
   *  2. outside any transaction or lock: record a durable receipt, then publish verified bytes via an atomic hard link;
   *  3. short transaction again: still referenced?  no -> the owner replaced / removed it meanwhile; unlink our file.
   *
   * The receipt remains even after a crash, row deletion or another publisher's cleanup. A later receipt sweep retries
   * fingerprint-verified, reference-guarded cleanup, without assuming any upper bound on I/O delay.
   */
  private async finishAttached(
    asset: Asset,
  ): Promise<'PUBLISHED' | 'UNREFERENCED' | 'GONE'> {
    const first = await this.publicationState(asset.id, asset.caseId);
    if (!first) {
      await this.retireFinal(asset);
      return 'GONE';
    }
    if (!first.referenced) {
      await this.retireFinal(first.row);
      return 'UNREFERENCED';
    }
    const { row } = first;
    await this.storage.ensurePublicationReceipt(
      row.id,
      row.contentType,
      row.sizeBytes,
      row.sha256,
    );
    const final = await this.storage.readFinal(
      row.id,
      row.contentType,
      row.sizeBytes,
      row.sha256,
    );
    if (final.kind === 'error')
      throw new Error('Attached branding unreadable.');
    if (final.kind === 'missing') {
      const staged = await this.storage.readStaged(
        row.id,
        row.contentType,
        row.sizeBytes,
        row.sha256,
      );
      if (staged.kind !== 'ok')
        throw new Error('Attached branding recovery file unavailable.');
      await this.storage.copyToFinal(row.id, row.contentType, staged.buffer);
    }
    const confirmed = await this.publicationState(asset.id, asset.caseId);
    if (!confirmed?.referenced) {
      await this.retireFinal(row);
      return confirmed ? 'UNREFERENCED' : 'GONE';
    }
    return 'PUBLISHED';
  }

  /** Unlinks a public file nothing references. `deleteImage` refuses (silently) while any tenant row still does. */
  private async retireFinal(asset: Pick<Asset, 'id' | 'contentType'>) {
    await this.storage.removeUnreferencedFinal(asset.id, asset.contentType);
  }

  /** Both private and public copies verified missing (a transient error is not "unavailable"). */
  private async attachedAvailability(caseId: string, kind: BrandingKind) {
    const asset = await this.prisma.onboardingCaseAsset.findFirst({
      where: { caseId, kind, status: 'ATTACHED' },
    });
    if (!asset) return null;
    const [final, staged] = await Promise.all([
      this.storage.readFinal(
        asset.id,
        asset.contentType,
        asset.sizeBytes,
        asset.sha256,
      ),
      this.storage.readStaged(
        asset.id,
        asset.contentType,
        asset.sizeBytes,
        asset.sha256,
      ),
    ]);
    return {
      id: asset.id,
      unavailable: final.kind === 'missing' && staged.kind === 'missing',
    };
  }

  /**
   * Recovery only (FAILED case, tenant exists, `ONBOARDING_BRANDING_ATTACH_FAILED`): retires an ATTACHED asset whose
   * bytes are gone from both the private and the public location. The restaurant's reference is cleared only if it
   * STILL names that file (compare-and-set under the restaurant lock), so a logo / cover Staff set meanwhile is never
   * overwritten. Refuses (409, nothing changed) while the image is actually available: retry provisioning instead.
   */
  private async retireUnavailableAttached(
    tx: Prisma.TransactionClient,
    owner: { restaurantId: string | null },
    active: Asset,
    checked: { id: string; unavailable: boolean } | null,
    reason: Extract<DiscardReason, 'REPLACED' | 'REMOVED'>,
    now: Date,
  ): Promise<boolean> {
    if (
      !checked ||
      checked.id !== active.id ||
      !checked.unavailable ||
      !owner.restaurantId ||
      active.attachedRestaurantId !== owner.restaurantId
    )
      return onboardingError(
        HttpStatus.CONFLICT,
        BRANDING_ERROR.available,
        'This branding image is still available. Retry provisioning instead.',
      );
    await tx.$queryRaw`SELECT id FROM onboarding_case_assets WHERE id = ${active.id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM restaurants WHERE id = ${owner.restaurantId}::uuid FOR UPDATE`;
    const path = finalAssetPath(active.id, active.contentType);
    const cleared = path
      ? await tx.restaurant.updateMany({
          where: {
            id: owner.restaurantId,
            ...(active.kind === 'LOGO'
              ? { logoAssetPath: path }
              : { coverAssetPath: path }),
          },
          data:
            active.kind === 'LOGO'
              ? { logoAssetPath: null }
              : { coverAssetPath: null },
        })
      : { count: 0 };
    await tx.onboardingCaseAsset.update({
      where: { id: active.id },
      // The lifecycle CHECK: a DISCARDED row has no attach timestamp.
      data: {
        status: 'DISCARDED',
        discardedAt: now,
        discardReason: reason,
        attachedAt: null,
        attachedRestaurantId: null,
      },
    });
    return cleared.count === 1;
  }

  /** Removes the files of one asset row and stamps the row. Best-effort: the sweep repeats it. */
  private async cleanupRow(asset: Asset) {
    try {
      if (await this.storage.isWritePending(asset.id)) return;
      let stamp = true;
      if (asset.status === 'ATTACHED') {
        const state = await this.finishAttached(asset);
        // Delay private-row cleanup briefly; durable public receipts, not this grace period, protect late publishers.
        if (state === 'UNREFERENCED')
          stamp =
            !!asset.attachedAt &&
            asset.attachedAt.getTime() < Date.now() - BRANDING_ORPHAN_GRACE_MS;
      }
      await this.storage.removeStaged(asset.id, asset.contentType);
      if (asset.status !== 'ATTACHED')
        await this.storage.removeUnreferencedFinal(asset.id, asset.contentType);
      if (stamp)
        await this.prisma.onboardingCaseAsset.updateMany({
          where: { id: asset.id, filesCleanedAt: null },
          data: { filesCleanedAt: new Date() },
        });
    } catch {
      this.logger.warn('Could not remove a branding file; the sweep retries.');
    }
  }

  private async cleanupCase(id: string) {
    const rows = await this.prisma.onboardingCaseAsset.findMany({
      where: {
        caseId: id,
        filesCleanedAt: null,
        status: { in: ['ATTACHED', 'DISCARDED'] },
      },
    });
    for (const row of rows) await this.cleanupRow(row);
  }

  /**
   * The periodic sweep (hourly, like the staged-menu sweep). Every step is idempotent and safe to run from several
   * API instances at once; the case row lock is always taken before an asset row (same order as every action).
   */
  async cleanup(now = new Date()) {
    await this.expireStaged(now);
    await this.discardForTerminalCases();
    await this.cleanRows();
    await this.storage.sweepPublicationReceipts();
    await this.deleteSettledRows(now);
    await this.removeOrphans(now);
  }

  /** STAGED assets past their expiry of cases that have not committed to creating the restaurant. */
  private async expireStaged(now: Date) {
    const due = await this.prisma.onboardingCaseAsset.findMany({
      where: {
        status: 'STAGED',
        expiresAt: { lte: now },
        case: {
          restaurantId: null,
          restaurantProvisionedAt: null,
          status: { not: 'PROVISIONING' },
        },
      },
      select: { caseId: true },
      distinct: ['caseId'],
      take: CLEANUP_BATCH,
    });
    for (const { caseId } of due) {
      await this.prisma.$transaction(async (tx) => {
        const row = await lockCase(tx, caseId);
        if (
          !row ||
          row.restaurantId ||
          row.restaurantProvisionedAt ||
          row.status === 'PROVISIONING'
        )
          return;
        const candidates = await tx.onboardingCaseAsset.findMany({
          where: { caseId, status: 'STAGED', expiresAt: { lte: now } },
          select: { id: true, kind: true },
        });
        const pending = await Promise.all(
          candidates.map((asset) => this.storage.isWritePending(asset.id)),
        );
        const expired = candidates.filter((_, index) => !pending[index]);
        if (!expired.length) return;
        await tx.onboardingCaseAsset.updateMany({
          where: { id: { in: expired.map((asset) => asset.id) } },
          data: {
            status: 'DISCARDED',
            discardedAt: now,
            discardReason: 'EXPIRED',
          },
        });
        // The view changed (present -> expired): move the revision so an open console re-reads it.
        await tx.onboardingCase.update({
          where: { id: caseId },
          data: { revision: { increment: 1 } },
        });
        await this.audit.record(
          {
            admin: null,
            action: 'onboarding.branding_expired',
            details: { caseId, kinds: expired.map((asset) => asset.kind) },
          },
          tx,
        );
      });
    }
  }

  /** Safety net for cancel / archive / delivery paths whose own discard could not run. */
  private async discardForTerminalCases() {
    const open = await this.prisma.onboardingCaseAsset.findMany({
      where: {
        status: 'STAGED',
        case: { status: { in: ['CANCELLED', 'DELIVERED'] } },
      },
      select: { caseId: true, case: { select: { status: true } } },
      distinct: ['caseId'],
      take: CLEANUP_BATCH,
    });
    for (const { caseId, case: owner } of open) {
      await this.prisma.$transaction(async (tx) => {
        const row = await lockCase(tx, caseId);
        if (row?.status === 'CANCELLED' || row?.status === 'DELIVERED')
          await tx.onboardingCaseAsset.updateMany({
            where: { caseId, status: 'STAGED' },
            data: {
              status: 'DISCARDED',
              discardedAt: new Date(),
              discardReason:
                owner.status === 'DELIVERED'
                  ? 'CASE_DELIVERED'
                  : 'CASE_CANCELLED',
            },
          });
      });
    }
  }

  private async cleanRows() {
    const rows = await this.prisma.onboardingCaseAsset.findMany({
      where: {
        filesCleanedAt: null,
        status: { in: ['ATTACHED', 'DISCARDED'] },
      },
      take: CLEANUP_BATCH,
    });
    for (const row of rows) await this.cleanupRow(row);
  }

  /** Cleaned DISCARDED rows are only history; an EXPIRED marker is kept until it is acknowledged or irrelevant. */
  private async deleteSettledRows(now: Date) {
    await this.prisma.onboardingCaseAsset.deleteMany({
      where: {
        status: 'DISCARDED',
        filesCleanedAt: { not: null },
        discardReason: { not: 'EXPIRED' },
      },
    });
    const cutoff = new Date(now.getTime() - BRANDING_MARKER_RETENTION_MS);
    await this.prisma.$executeRaw`
      DELETE FROM onboarding_case_assets a
      WHERE a.status = 'DISCARDED' AND a.files_cleaned_at IS NOT NULL AND a.discard_reason = 'EXPIRED'
        AND (a.discarded_at < ${cutoff}
          OR EXISTS (SELECT 1 FROM onboarding_cases c WHERE c.id = a.case_id AND c.status IN ('CANCELLED', 'DELIVERED'))
          OR EXISTS (SELECT 1 FROM onboarding_case_assets b WHERE b.case_id = a.case_id AND b.kind = a.kind AND b.status IN ('STAGED', 'ATTACHED')))`;
  }

  /** Private-directory files no live row owns (a crash between the file write and the row commit, a cascaded case). */
  private async removeOrphans(now: Date) {
    const cutoff = now.getTime() - BRANDING_ORPHAN_GRACE_MS;
    const old = (await this.storage.listStaging()).filter(
      (file) => file.modifiedAt.getTime() < cutoff,
    );
    const temp = old.filter((file) => isStagingTempFile(file.name));
    for (const file of temp) {
      const identity = parseStagingFileName(`${file.name.slice(5)}.png`);
      if (identity && (await this.storage.isWritePending(identity.id)))
        continue;
      await this.storage.removeStagingFile(file.name);
    }
    const named = old
      .map((file) => ({ file, parsed: parseStagingFileName(file.name) }))
      .filter((entry) => entry.parsed);
    if (!named.length) return;
    const owners = await this.prisma.onboardingCaseAsset.findMany({
      where: { id: { in: named.map((entry) => entry.parsed!.id) } },
      select: { id: true, filesCleanedAt: true },
    });
    // Branding and menu uploads use the same private directory: neither sweeper may remove the other's live file.
    const menuOwners = await this.prisma.onboardingCaseMenuImage.findMany({
      where: { id: { in: named.map((entry) => entry.parsed!.id) } },
      select: { id: true },
    });
    const live = new Set([
      ...owners
        .filter((owner) => !owner.filesCleanedAt)
        .map((owner) => owner.id),
      ...menuOwners.map((owner) => owner.id),
    ]);
    for (const { file, parsed } of named) {
      if (live.has(parsed!.id)) continue;
      if (await this.storage.isWritePending(parsed!.id)) continue;
      // An upload may have committed its ownership since the scan.
      const [branding, menu] = await Promise.all([
        this.prisma.onboardingCaseAsset.count({
          where: { id: parsed!.id, filesCleanedAt: null },
        }),
        this.prisma.onboardingCaseMenuImage.count({
          where: { id: parsed!.id },
        }),
      ]);
      if (!branding && !menu) await this.storage.removeStagingFile(file.name);
    }
  }

  // ------------------------------------------------------------------ internals

  /** The shared refusal for a case that is gone, changed by someone else, or not editable branding-wise. */
  private refused(
    row: {
      status: Parameters<typeof isEditable>[0];
      mode: string | null;
      revision: number;
      restaurantId: string | null;
      restaurantProvisionedAt: Date | null;
      archivedAt: Date | null;
      lastErrorCode: string | null;
    } | null,
    revision: number,
  ): CaseOutcome<never> | null {
    if (!row) return { outcome: 'notFound' };
    if (row.revision !== revision)
      return { outcome: 'revisionConflict', currentRevision: row.revision };
    // A FAILED case whose logo / cover could not be attached stays editable for the branding images ONLY.
    if (
      (!isEditable(row.status) && !canRecoverBranding(row)) ||
      !isBranded(row.mode)
    )
      return { outcome: 'notEditable', status: row.status };
    return null;
  }

  /** Cheap pre-check so a refused request never writes a file. The transaction decides authoritatively. */
  private async refusal(id: string, revision: number) {
    const row = await this.prisma.onboardingCase.findUnique({
      where: { id },
      select: {
        status: true,
        mode: true,
        revision: true,
        restaurantId: true,
        restaurantProvisionedAt: true,
        archivedAt: true,
        lastErrorCode: true,
      },
    });
    const refused = this.refused(row, revision);
    if (refused) return { refused, createDirectory: false };
    const available = await this.storage.storageAvailable();
    if (
      !available &&
      ((row && canRecoverBranding(row)) ||
        !(await canInitializeOnboardingStaging(this.prisma)))
    )
      onboardingError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'ONBOARDING_BRANDING_STORAGE_UNAVAILABLE',
        'Branding storage is unavailable. Verify the shared volume and try again.',
      );
    return { refused: null, createDirectory: !available };
  }
}
