import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { BranchStatus } from '../generated/prisma/client';
import {
  planNameTranslations,
  type NameTranslationView,
} from '../common/name-translations';
import { ContactValidationError, normalizePhone } from '../restaurants/restaurant-contact';
import type { Prisma } from '../generated/prisma/client';
import {
  decideDestinationChange,
  describeBranchWhatsappRouting,
  effectiveWhatsappNumber,
  type BranchWhatsappRoutingView,
  type ConfirmedWhatsappDestination,
} from '../restaurants/whatsapp-destination';
import { createBranchPublicId } from './branch-public-id';

/**
 * Safe Staff-facing Branch shape (API_CONVENTIONS.md #59: Restaurant
 * Branches is the canonical "Small Admin Collection" example). Mirrors
 * `AuthContextBranch`'s deliberately minimal field set (id, name, status)
 * rather than the full Prisma row -- `timezone`/`phone`/`address` belong to
 * a future Branch-detail/settings slice (STAFF_DASHBOARD_UX_SPEC.md #178),
 * not this list. `status` is current operational state, not authorization
 * (AUTH_TENANCY_SPEC.md #148A): an INACTIVE Branch within scope is still
 * listed -- Branch status never expands or reduces authorization scope.
 */
export interface BranchListItem {
  id: string;
  /** The default-locale name (also the legacy single-language value). */
  name: string;
  /** Per-locale display names (Bilingual Branch names); always includes the default locale. */
  translations: NameTranslationView[];
  status: BranchStatus;
  timezone: string;
  phone: string | null;
  address: string | null;
  /** The Branch-specific WhatsApp order number (null = uses the Restaurant number). */
  whatsappNumber: string | null;
  /** The number WhatsApp orders from this Branch actually go to, and whether receipts can be verified. */
  whatsappRouting: BranchWhatsappRoutingView;
}

const BRANCH_TRANSLATIONS_SELECT = {
  select: { locale: true, name: true },
  orderBy: { locale: 'asc' },
} as const;

const BRANCH_LIST_SELECT = {
  id: true,
  name: true,
  status: true,
  timezone: true,
  phone: true,
  address: true,
  whatsappNumber: true,
  translations: BRANCH_TRANSLATIONS_SELECT,
} as const;

/** Adds the effective WhatsApp routing (Branch number, else the Restaurant number) to a stored Branch row. */
function withWhatsappRouting<T extends { whatsappNumber: string | null }>(
  row: T,
  restaurantNumber: string | null,
): T & { whatsappRouting: BranchWhatsappRoutingView } {
  return {
    ...row,
    whatsappRouting: describeBranchWhatsappRouting({
      branchNumber: row.whatsappNumber,
      restaurantNumber,
    }),
  };
}

/** Validates a Branch WhatsApp number exactly like the Restaurant WhatsApp contact; null = no override. */
function normalizeBranchWhatsapp(value: string | null): { ok: true; value: string | null } | { ok: false } {
  if (value === null) return { ok: true, value: null };
  try {
    return { ok: true, value: normalizePhone('whatsapp', value) };
  } catch (error) {
    if (error instanceof ContactValidationError) return { ok: false };
    throw error;
  }
}

/**
 * The minimum safe authorized scope this query needs -- exactly the fields
 * already produced by `RestaurantAccessGuard` on `request.restaurantAccess`.
 * Never the full Express request, never a re-derived Role/Membership query.
 */
export interface AuthorizedBranchScope {
  restaurantId: string;
  membershipId: string;
  allBranches: boolean;
}

/** The safe Branch detail shape returned by Create (Business Foundation K). Never `restaurantId`, `publicId`, `createdAt`, or `updatedAt`. */
export interface CreatedBranch {
  id: string;
  name: string;
  translations: NameTranslationView[];
  status: BranchStatus;
  timezone: string;
  phone: string | null;
  address: string | null;
  whatsappNumber: string | null;
  whatsappRouting: BranchWhatsappRoutingView;
}

/**
 * Saving a WhatsApp number that CHANGES (or clears) the number a Branch's orders go to needs explicit
 * confirmation (DEC-078): a mistyped number would silently send customers' orders to a stranger. `current`
 * / `next` are the AUTHORITATIVE effective numbers before and after, read under lock in the same
 * transaction as the write (null = no destination); a confirmation is valid only for that exact pair.
 */
export interface DestinationConfirmationRequired {
  outcome: 'destinationConfirmationRequired';
  current: string | null;
  next: string | null;
}

export type CreateBranchResult =
  | { outcome: 'created'; data: CreatedBranch }
  | { outcome: 'defaultNameRequired' }
  | { outcome: 'invalidWhatsappNumber' }
  | DestinationConfirmationRequired;

export type UpdateBranchResult =
  | { outcome: 'updated'; data: UpdatedBranch }
  | { outcome: 'defaultNameRequired' }
  | { outcome: 'invalidWhatsappNumber' }
  | DestinationConfirmationRequired;

/**
 * Client-writable Create Branch input, already DTO-validated and
 * normalized (trimmed; empty optional strings already reduced to `null`).
 * `restaurantId` here is the Backend-authorized value from
 * `request.restaurantAccess.restaurantId` -- never a client-supplied value.
 */
export interface CreateBranchInput {
  restaurantId: string;
  name: string;
  /** Optional per-locale names (empty name removes that locale); see `name-translations.ts`. */
  translations?: NameTranslationView[];
  timezone: string;
  phone: string | null;
  address: string | null;
  /** Optional Branch-specific WhatsApp order number; null / omitted = use the Restaurant number. */
  whatsappNumber?: string | null;
  /** The exact current -> next destination pair the caller confirmed (DEC-078); bound to that pair. */
  confirmedWhatsappDestination?: ConfirmedWhatsappDestination;
}

/** The safe Branch shape returned by Activate (Business Foundation M). Exactly `id` and `status` -- never any other field. */
export interface ActivatedBranch {
  id: string;
  status: BranchStatus;
}

/**
 * `branchId` here is the already-authorized `request.branchAccess.branchId`
 * (produced by `BranchManagementAccessGuard`) -- never the raw `:branchId`
 * route parameter or any client-supplied identifier.
 */
export interface ActivateBranchInput {
  branchId: string;
}

/** The safe Branch shape returned by Update (Business Foundation N). Never `restaurantId`, `publicId`, `createdAt`, or `updatedAt`. */
export interface UpdatedBranch {
  id: string;
  name: string;
  translations: NameTranslationView[];
  status: BranchStatus;
  timezone: string;
  phone: string | null;
  address: string | null;
  whatsappNumber: string | null;
  whatsappRouting: BranchWhatsappRoutingView;
}

/**
 * `branchId` is the already-authorized `request.branchAccess.branchId`
 * (produced by `BranchManagementAccessGuard`) -- never the raw `:branchId`
 * route parameter. `name`/`timezone`/`phone`/`address` are already
 * DTO-validated and normalized; each is a genuinely optional partial-update
 * field -- `undefined` means "field was omitted, leave unchanged" and must
 * be distinguished from a present value (including `null` for
 * `phone`/`address`, which means "clear this field"). The service builds
 * Prisma's `data` object explicitly field-by-field (checking each field for
 * presence), never by spreading this input -- matching the same explicit
 * convention `createBranch` already uses, so no future field ever silently
 * becomes persistence authority and `status` can never appear here at all.
 */
export interface UpdateBranchInput {
  /** The caller's Restaurant (from `request.restaurantAccess`); only used to read its default locale. */
  restaurantId: string;
  branchId: string;
  name?: string;
  translations?: NameTranslationView[];
  timezone?: string;
  phone?: string | null;
  address?: string | null;
  /** `undefined` = leave unchanged; `null` = clear (back to the Restaurant number). */
  whatsappNumber?: string | null;
  /** The exact current -> next destination pair the caller confirmed (DEC-078); bound to that pair. */
  confirmedWhatsappDestination?: ConfirmedWhatsappDestination;
}

/**
 * Business Foundation J (corrected): Branch list honors the caller's
 * current ACTIVE RestaurantMembership Branch scope, reusing the same
 * semantics `/auth/me`'s `AuthContextService` already established
 * (AUTH_TENANCY_SPEC.md #58-61A) rather than a separate, looser policy.
 * `branches.view` gates whether the caller may call this route at all; it
 * does not widen which Branches within it they may see.
 */
@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  /** The Restaurant's primary WhatsApp number: the fallback every Branch without its own number uses. */
  private async restaurantWhatsappNumber(restaurantId: string): Promise<string | null> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { whatsappNumber: true },
    });
    return restaurant?.whatsappNumber ?? null;
  }

  /**
   * Reads, and row-locks until the surrounding transaction ends, the two rows the effective destination
   * depends on: the Branch (`FOR UPDATE`, so a concurrent editor of the same Branch waits and then sees
   * our result) and its Restaurant (`FOR SHARE`, so the fallback number cannot change between the
   * comparison and the write: a Restaurant contact update waits for us). A single statement, scoped by
   * BOTH ids, so a Branch of another Restaurant is never read.
   */
  private async lockBranchAndRestaurant(
    tx: Prisma.TransactionClient,
    branchId: string,
    restaurantId: string,
  ): Promise<{ branchNumber: string | null; restaurantNumber: string | null }> {
    const rows = await tx.$queryRaw<
      { branch_number: string | null; restaurant_number: string | null }[]
    >`SELECT b.whatsapp_number AS branch_number, r.whatsapp_number AS restaurant_number
        FROM branches b
        JOIN restaurants r ON r.id = b.restaurant_id
       WHERE b.id = ${branchId}::uuid AND b.restaurant_id = ${restaurantId}::uuid
         FOR UPDATE OF b FOR SHARE OF r`;
    return {
      branchNumber: rows[0]?.branch_number ?? null,
      restaurantNumber: rows[0]?.restaurant_number ?? null,
    };
  }

  /** Locks the Restaurant row (`FOR SHARE`) and returns its fallback number, for a Branch being created. */
  private async lockRestaurantNumber(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<string | null> {
    const rows = await tx.$queryRaw<{ restaurant_number: string | null }[]>`
      SELECT whatsapp_number AS restaurant_number FROM restaurants
       WHERE id = ${restaurantId}::uuid FOR SHARE`;
    return rows[0]?.restaurant_number ?? null;
  }

  async listBranches(scope: AuthorizedBranchScope): Promise<BranchListItem[]> {
    const restaurantNumber = await this.restaurantWhatsappNumber(scope.restaurantId);
    if (scope.allBranches) {
      // Explicitly Tenant-scoped by the query itself (AUTH_TENANCY_SPEC.md
      // #61A), not merely trusted from RestaurantAccessGuard having already
      // authorized this restaurantId -- defense in depth.
      const rows = await this.prisma.branch.findMany({
        where: { restaurantId: scope.restaurantId },
        orderBy: { id: 'asc' },
        select: BRANCH_LIST_SELECT,
      });
      return rows.map((row) => withWhatsappRouting(row, restaurantNumber));
    }

    // AUTH_TENANCY_SPEC.md #61A: a RestaurantMembershipBranch row is a valid
    // grant only when Branch.restaurantId equals the Membership's own
    // restaurantId. Requiring both restaurantMembershipId AND
    // branch.restaurantId in the same query -- never restaurantMembershipId
    // alone -- means a malformed cross-Restaurant assignment row can never
    // surface a foreign Branch here, regardless of how it came to exist.
    const rows = await this.prisma.restaurantMembershipBranch.findMany({
      where: {
        restaurantMembershipId: scope.membershipId,
        branch: { restaurantId: scope.restaurantId },
      },
      orderBy: { branch: { id: 'asc' } },
      select: {
        branch: { select: BRANCH_LIST_SELECT },
      },
    });

    return rows.map((row) => withWhatsappRouting(row.branch, restaurantNumber));
  }

  /**
   * Business Foundation K: creates a new Branch. `restaurantId` authority
   * comes only from the caller (already the Backend-authorized
   * `request.restaurantAccess.restaurantId` by the time it reaches here --
   * this service does not re-derive or re-trust any other source).
   * `publicId` is Backend-generated and independent from the internal `id`
   * (never derived from it). `status` is always `INACTIVE` on creation --
   * Branch creation and Branch activation are separate lifecycle concerns,
   * and the client cannot choose an initial status. The Prisma `data`
   * object is built explicitly field-by-field, never a spread of the
   * input, so DTO growth can never silently become persistence authority.
   */
  async createBranch(input: CreateBranchInput): Promise<CreateBranchResult> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: input.restaurantId },
      select: { defaultLocale: true },
    });
    const planned = planNameTranslations({
      defaultLocale: restaurant.defaultLocale,
      name: input.name,
      translations: input.translations,
    });
    if (!planned.ok) {
      return { outcome: 'defaultNameRequired' };
    }
    const { plan } = planned;
    const whatsapp = normalizeBranchWhatsapp(input.whatsappNumber ?? null);
    if (!whatsapp.ok) {
      return { outcome: 'invalidWhatsappNumber' };
    }

    // The destination check and the insert share one transaction with the Restaurant row locked, so the
    // fallback a new Branch would inherit cannot change between the confirmation and the write.
    const created = await this.prisma.$transaction(async (tx) => {
      let restaurantNumber: string | null | undefined;
      if (whatsapp.value !== null) {
        restaurantNumber = await this.lockRestaurantNumber(tx, input.restaurantId);
        // A new Branch would otherwise inherit the Restaurant number: a different number is a change.
        const current = effectiveWhatsappNumber({
          branchNumber: null,
          restaurantNumber,
        });
        const next = effectiveWhatsappNumber({
          branchNumber: whatsapp.value,
          restaurantNumber,
        });
        const decision = decideDestinationChange({
          current,
          next,
          confirmed: input.confirmedWhatsappDestination,
        });
        if (decision.status === 'confirmation_required') {
          return {
            kind: 'confirm',
            current: decision.current,
            next: decision.next,
          } as const;
        }
      }

      const row = await tx.branch.create({
        data: {
          restaurantId: input.restaurantId,
          publicId: createBranchPublicId(),
          name: plan.name ?? input.name,
          status: 'INACTIVE',
          timezone: input.timezone,
          phone: input.phone,
          address: input.address,
          whatsappNumber: whatsapp.value,
          translations: { create: plan.upserts },
        },
        select: {
          id: true,
          name: true,
          translations: BRANCH_TRANSLATIONS_SELECT,
          status: true,
          timezone: true,
          phone: true,
          address: true,
          whatsappNumber: true,
        },
      });
      return { kind: 'done', row, restaurantNumber } as const;
    });
    if (created.kind === 'confirm') {
      return {
        outcome: 'destinationConfirmationRequired',
        current: created.current,
        next: created.next,
      };
    }
    const restaurantNumber =
      created.restaurantNumber !== undefined
        ? created.restaurantNumber
        : await this.restaurantWhatsappNumber(input.restaurantId);
    return {
      outcome: 'created',
      data: withWhatsappRouting(created.row, restaurantNumber),
    };
  }

  /**
   * Business Foundation M, settled contract: activates an already-existing,
   * already-authorized Branch. `branchId` authority comes only from the
   * caller (`request.branchAccess.branchId`, already resolved by
   * `BranchManagementAccessGuard`) -- this service performs no Membership
   * query and re-runs no Branch authorization of its own. `status` is
   * always explicitly set to `ACTIVE`, never derived from the request body
   * (the route has no writable body field at all). `INACTIVE -> ACTIVE` and
   * `ACTIVE -> ACTIVE` both succeed identically -- repeated activation
   * converges on the same business state, so there is no
   * activation-specific conflict to detect. No Table or QrCode row is
   * touched; Branch activation changes only `Branch.status`.
   */
  async activateBranch(input: ActivateBranchInput): Promise<ActivatedBranch> {
    return this.prisma.branch.update({
      where: { id: input.branchId },
      data: { status: 'ACTIVE' },
      select: { id: true, status: true },
    });
  }

  /**
   * FT-12: deactivates an already-existing, already-authorized Branch --
   * the exact mirror of `activateBranch` above, `ACTIVE -> INACTIVE`. Does
   * not touch, and does not need to touch, historical Orders/Tables/
   * Delivery zones/Staff Branch access: those all reference `Branch.id`
   * directly (never derive validity from `Branch.status`), and existing
   * runtime rules already treat an INACTIVE Branch as non-operational for
   * NEW activity while leaving every historical row and every
   * `RestaurantMembershipBranch` grant completely untouched (DATABASE_SPEC.md
   * #137: entities referenced by history become INACTIVE, never deleted).
   * `ACTIVE -> INACTIVE` and `INACTIVE -> INACTIVE` both succeed identically
   * -- idempotent, same rationale as Activate.
   */
  async deactivateBranch(input: ActivateBranchInput): Promise<ActivatedBranch> {
    return this.prisma.branch.update({
      where: { id: input.branchId },
      data: { status: 'INACTIVE' },
      select: { id: true, status: true },
    });
  }

  /**
   * Business Foundation N, settled contract: partial update of an
   * already-existing, already-authorized Branch's basic info. `branchId`
   * authority comes only from the caller (`request.branchAccess.branchId`,
   * already resolved by `BranchManagementAccessGuard`) -- this service
   * performs no Membership query and re-runs no Branch authorization of its
   * own. Only fields actually present on `input` (`!== undefined`) are
   * included in the Prisma `data` object -- an omitted field is left
   * completely untouched, while an explicit `null` for `phone`/`address`
   * is persisted as `null`. `status` never appears in `data`; it is
   * read-only response information here, mutated only by Foundation M's
   * dedicated `/activate` action. An empty `input` (all four fields
   * omitted) still performs the update call with an empty `data` object --
   * Prisma supports this as a safe no-op that returns the current row
   * (verified against this repository's real database in Foundation N's
   * E2E suite). No Table or QrCode row is touched.
   */
  async updateBranch(input: UpdateBranchInput): Promise<UpdateBranchResult> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: input.restaurantId },
      select: { defaultLocale: true },
    });
    const planned = planNameTranslations({
      defaultLocale: restaurant.defaultLocale,
      name: input.name,
      translations: input.translations,
    });
    if (!planned.ok) {
      return { outcome: 'defaultNameRequired' };
    }
    const { plan } = planned;

    const data: {
      name?: string;
      timezone?: string;
      phone?: string | null;
      address?: string | null;
      whatsappNumber?: string | null;
    } = {};

    let whatsapp: { ok: true; value: string | null } | undefined;
    if (input.whatsappNumber !== undefined) {
      const normalized = normalizeBranchWhatsapp(input.whatsappNumber);
      if (!normalized.ok) {
        return { outcome: 'invalidWhatsappNumber' };
      }
      whatsapp = normalized;
      data.whatsappNumber = normalized.value;
    }

    if (plan.name !== undefined) {
      data.name = plan.name;
    }
    if (input.timezone !== undefined) {
      data.timezone = input.timezone;
    }
    if (input.phone !== undefined) {
      data.phone = input.phone;
    }
    if (input.address !== undefined) {
      data.address = input.address;
    }

    // The row update and its translation writes commit together (the branch id
    // is the already-authorized `request.branchAccess.branchId`, so every
    // translation row is scoped to that Restaurant's own Branch). When the WhatsApp number is
    // being written, the destination comparison happens INSIDE this transaction with the Branch and
    // Restaurant rows locked, so what the caller confirmed is exactly what is replaced (DEC-078).
    const result = await this.prisma.$transaction(async (tx) => {
      let restaurantNumber: string | null | undefined;
      if (whatsapp !== undefined) {
        const locked = await this.lockBranchAndRestaurant(
          tx,
          input.branchId,
          input.restaurantId,
        );
        restaurantNumber = locked.restaurantNumber;
        const current = effectiveWhatsappNumber({
          branchNumber: locked.branchNumber,
          restaurantNumber,
        });
        const next = effectiveWhatsappNumber({
          branchNumber: whatsapp.value,
          restaurantNumber,
        });
        const decision = decideDestinationChange({
          current,
          next,
          confirmed: input.confirmedWhatsappDestination,
        });
        if (decision.status === 'confirmation_required') {
          return {
            kind: 'confirm',
            current: decision.current,
            next: decision.next,
          } as const;
        }
      }
      for (const row of plan.upserts) {
        await tx.branchTranslation.upsert({
          where: {
            branchId_locale: { branchId: input.branchId, locale: row.locale },
          },
          create: { branchId: input.branchId, locale: row.locale, name: row.name },
          update: { name: row.name },
        });
      }
      if (plan.deleteLocales.length > 0) {
        await tx.branchTranslation.deleteMany({
          where: { branchId: input.branchId, locale: { in: plan.deleteLocales } },
        });
      }
      const row = await tx.branch.update({
        where: { id: input.branchId },
        data,
        select: {
          id: true,
          name: true,
          translations: BRANCH_TRANSLATIONS_SELECT,
          status: true,
          timezone: true,
          phone: true,
          address: true,
          whatsappNumber: true,
        },
      });
      return { kind: 'done', row, restaurantNumber } as const;
    });
    if (result.kind === 'confirm') {
      return {
        outcome: 'destinationConfirmationRequired',
        current: result.current,
        next: result.next,
      };
    }
    const restaurantNumber =
      result.restaurantNumber !== undefined
        ? result.restaurantNumber
        : await this.restaurantWhatsappNumber(input.restaurantId);
    return {
      outcome: 'updated',
      data: withWhatsappRouting(result.row, restaurantNumber),
    };
  }
}
