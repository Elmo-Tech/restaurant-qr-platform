import { Injectable } from '@nestjs/common';
import { createBranchPublicId } from '../../branches/branch-public-id';
import { parseSchedule } from '../../branches/branch-hours';
import { PrismaService } from '../../database/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import type { FeatureMap } from '../../entitlements/features';
import {
  isUuid,
  type ModeConfig,
  type OnboardingDetails,
  type OnboardingModeKey,
} from './onboarding-details';
import {
  DEFAULT_ADDITIONAL_BRANCH_LIMIT,
  branchLimitFor,
  decideOrdering,
  featuresOfPackage,
  normalizeBranchPhone,
  validateOperations,
  type HoursDraft,
  type OperationsProblem,
  type OrderingDecision,
} from './onboarding-operations';

type Db = Pick<Prisma.TransactionClient, 'package'>;

/** What the console shows for the branches / operations step, recomputed on every read. */
export interface OperationsView {
  limits: {
    maxAdditionalBranches: number;
    /** No package carries a branch limit today: this is a platform safety bound. */
    source: 'PLATFORM_CAP';
  };
  ordering: {
    state: 'READY' | 'PACKAGE_REQUIRED' | 'PACKAGE_NOT_AVAILABLE';
    /** What provisioning would write and what guests could do; null until an ACTIVE package is chosen. */
    decision: OrderingDecision | null;
  };
}

export interface OperationsAssessment {
  view: OperationsView | null;
  problems: OperationsProblem[];
}

export type ApplyOperationsResult =
  | { ok: true; additionalBranches: number; whatsappOrderingEnabled: boolean }
  | {
      ok: false;
      code: 'ONBOARDING_OPERATIONS_INVALID' | 'ONBOARDING_OPERATIONS_NOT_FRESH';
    };

/**
 * Onboarding V2 branches / operational settings: the read-side assessment shown in the console, and the write that
 * provisioning runs INSIDE the restaurant-creation transaction (so the checkpoint, the extra branches and the
 * ordering switches commit or roll back together, and a retry never re-applies them).
 */
@Injectable()
export class OnboardingOperationsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The authoritative feature map of an ACTIVE package; a restaurant created now has no overrides. */
  async featuresOfActivePackage(
    packageId: string | null,
    db: Db = this.prisma,
  ): Promise<FeatureMap | null> {
    if (!isUuid(packageId)) return null;
    const pkg = await db.package.findFirst({
      where: { id: packageId, status: 'ACTIVE' },
      select: { features: { select: { feature: true } } },
    });
    // A package with no feature rows is valid (menu-only); only a missing / archived package is null.
    return pkg
      ? featuresOfPackage(pkg.features.map((row) => row.feature))
      : null;
  }

  /** Problems and view for one case; a DEMO has neither (it needs no customer, branch or ordering details). */
  async assess(
    mode: OnboardingModeKey | null,
    config: ModeConfig,
    details: OnboardingDetails,
  ): Promise<OperationsAssessment> {
    if (mode === 'DEMO') return { view: null, problems: [] };
    const features = await this.featuresOfActivePackage(config.packageId);
    return assessWith(mode, config, details, features);
  }

  /**
   * Writes the prepared operations for a restaurant created IN THIS transaction: the ordering switches, the primary
   * branch's hours and the additional branches. Refuses (writes nothing) when the draft no longer validates or when
   * the restaurant already has more than its one primary branch, so no retry path can ever duplicate a branch.
   */
  async apply(
    tx: Prisma.TransactionClient,
    input: {
      restaurantId: string;
      restaurantTimezone: string;
      details: OnboardingDetails;
      features: FeatureMap;
    },
  ): Promise<ApplyOperationsResult> {
    const { restaurantId, details, features } = input;
    const operations = details.operations;
    const problems = validateOperations(operations, {
      features,
      restaurantWhatsapp: details.restaurant.whatsapp,
    });
    if (problems.length > 0)
      return { ok: false, code: 'ONBOARDING_OPERATIONS_INVALID' };

    const branches = await tx.branch.findMany({
      where: { restaurantId },
      select: { id: true },
    });
    if (branches.length !== 1)
      return { ok: false, code: 'ONBOARDING_OPERATIONS_NOT_FRESH' };

    const decision = decideOrdering(
      operations.ordering,
      features,
      details.restaurant.whatsapp,
    );
    const { switches } = decision;
    await tx.restaurant.update({
      where: { id: restaurantId },
      data: {
        whatsappOrderingEnabled: switches.whatsappOrderingEnabled,
        ...(switches.pickupEnabled !== null
          ? { pickupEnabled: switches.pickupEnabled }
          : {}),
        ...(switches.deliveryEnabled !== null
          ? { deliveryEnabled: switches.deliveryEnabled }
          : {}),
        ...(switches.tableOrderingEnabled !== null
          ? { tableOrderingEnabled: switches.tableOrderingEnabled }
          : {}),
      },
    });

    await writeHours(tx, restaurantId, branches[0].id, operations.primaryHours);
    for (const draft of operations.branches) {
      const created = await tx.branch.create({
        data: {
          publicId: createBranchPublicId(),
          restaurantId,
          name: draft.name ?? '',
          // Match the existing Staff branch creation contract; the owner activates additional branches explicitly.
          status: 'INACTIVE',
          timezone: draft.timezone ?? input.restaurantTimezone,
          phone: normalizeBranchPhone(draft.phone) ?? null,
          address: draft.address,
        },
        select: { id: true },
      });
      await writeHours(tx, restaurantId, created.id, draft.hours);
    }
    return {
      ok: true,
      additionalBranches: operations.branches.length,
      whatsappOrderingEnabled: switches.whatsappOrderingEnabled,
    };
  }
}

/** The assessment for an already-loaded feature map (null = no ACTIVE package); exported for unit tests. */
export function assessWith(
  mode: OnboardingModeKey | null,
  config: ModeConfig,
  details: OnboardingDetails,
  features: FeatureMap | null,
): OperationsAssessment {
  if (mode === 'DEMO') return { view: null, problems: [] };
  const problems = validateOperations(details.operations, {
    features,
    restaurantWhatsapp: details.restaurant.whatsapp,
  });
  return {
    problems,
    view: {
      limits: {
        maxAdditionalBranches: features
          ? branchLimitFor(features)
          : DEFAULT_ADDITIONAL_BRANCH_LIMIT,
        source: 'PLATFORM_CAP',
      },
      ordering: {
        state: features
          ? 'READY'
          : config.packageId === null
            ? 'PACKAGE_REQUIRED'
            : 'PACKAGE_NOT_AVAILABLE',
        decision: features
          ? decideOrdering(
              details.operations.ordering,
              features,
              details.restaurant.whatsapp,
            )
          : null,
      },
    },
  };
}

/** Opening hours through the existing schedule rules; ALWAYS_OPEN (or none) is the column default. */
async function writeHours(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  branchId: string,
  hours: HoursDraft | null,
): Promise<void> {
  if (hours === null || hours.mode === 'ALWAYS_OPEN') return;
  const intervals = parseSchedule(hours.days);
  // Validated before; an unexpected string / empty schedule must never reach the database.
  if (typeof intervals === 'string' || intervals.length === 0)
    throw new Error('ONBOARDING_OPERATIONS_INVALID_HOURS');
  await tx.branch.update({
    where: { id: branchId },
    data: { hoursMode: 'SCHEDULE' },
  });
  await tx.branchOpeningHour.createMany({
    data: intervals.map((interval) => ({
      restaurantId,
      branchId,
      dayOfWeek: interval.dayOfWeek,
      opensMinute: interval.opensMinute,
      closesMinute: interval.closesMinute,
    })),
  });
}
