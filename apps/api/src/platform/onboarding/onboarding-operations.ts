/**
 * Onboarding V2 — branches and operational settings (`details.operations`) and the automatic ordering
 * configuration. Pure functions, no I/O (the database half lives in `onboarding-operations.service.ts`).
 *
 * Two layers, exactly like `onboarding-details.ts`:
 * - the SANITIZER refuses anything that is not an allowed key with an allowed type and a hard cap (the whole write
 *   is refused), so no unknown key at any depth is ever stored;
 * - the VALIDATION accepts incomplete or wrong values in a saved draft and reports them as stable problem codes,
 *   reusing the existing rules (`parseSchedule` for hours, `normalizePhone`, `PROVISION_LIMITS`, `isValidTimezone`)
 *   so the wizard checks exactly what Staff / provisioning will accept.
 *
 * Backward compatibility: the PRIMARY branch stays `details.restaurant.branchName` + `address` (the customer step).
 * `details.operations` only holds ADDITIONAL branches and the operational settings; a case without it reads as the
 * empty draft, which changes nothing at provisioning.
 */
import { parseSchedule, type DayHoursInput } from '../../branches/branch-hours';
import {
  effectiveOrdering,
  type OrderingSwitches,
} from '../../entitlements/effective-ordering';
import { resolveFeatures, type FeatureMap } from '../../entitlements/features';
import {
  PROVISION_LIMITS,
  isValidTimezone,
} from '../../provisioning/provision-restaurant';
import {
  ContactValidationError,
  normalizePhone,
} from '../../restaurants/restaurant-contact';

// ---------------------------------------------------------------- shape

export const HOURS_MODES = ['ALWAYS_OPEN', 'SCHEDULE'] as const;
export type OperationsHoursMode = (typeof HOURS_MODES)[number];

/** The operator's choice for Pickup / Delivery orders when a package allows both destinations. */
export const ORDER_DESTINATIONS = ['DASHBOARD', 'WHATSAPP'] as const;
export type OrderDestination = (typeof ORDER_DESTINATIONS)[number];

/** Opening hours as the Staff form submits them (`UpdateBranchHoursDto`): HH:MM strings per weekday. */
export interface HoursDraft {
  mode: OperationsHoursMode;
  days: DayHoursInput[];
}

export interface OperationsBranchDraft {
  /** Client-generated stable id of this draft row (never a database id). Unique inside the case. */
  key: string;
  name: string | null;
  address: string | null;
  phone: string | null;
  /** null = the restaurant timezone (the customer step). */
  timezone: string | null;
  /** null = ALWAYS_OPEN, the default of a new branch. */
  hours: HoursDraft | null;
}

export interface OperationsOrderingDraft {
  /** Only honoured when both destinations are entitled (see `decideOrdering`); null = Dashboard. */
  destination: OrderDestination | null;
  /** null = leave the database default (on). */
  pickupEnabled: boolean | null;
  deliveryEnabled: boolean | null;
  tableOrderingEnabled: boolean | null;
}

export interface OperationsDraft {
  /** ADDITIONAL branches; the primary branch is the customer step's `branchName` / `address`. */
  branches: OperationsBranchDraft[];
  /** Opening hours of the primary branch; null = always open (unchanged). */
  primaryHours: HoursDraft | null;
  ordering: OperationsOrderingDraft;
}

/** Hard storage cap (the sanitizer refuses more); the working limit is `branchLimitFor`. */
export const MAX_STORED_BRANCHES = 50;
/**
 * How many ADDITIONAL branches an operator may prepare. No package carries a branch limit today (the Package model
 * has no such field and Staff `POST /branches` has no cap), so this is a platform safety bound, not a package rule.
 * It is the single place to read a future per-package limit from.
 */
export const DEFAULT_ADDITIONAL_BRANCH_LIMIT = 20;
export const branchLimitFor = (features: FeatureMap | null): number => {
  void features; // reserved: a per-package limit would be read from the package's features here
  return DEFAULT_ADDITIONAL_BRANCH_LIMIT;
};

const MAX_ADDRESS = 300;
const KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export const emptyOrdering = (): OperationsOrderingDraft => ({
  destination: null,
  pickupEnabled: null,
  deliveryEnabled: null,
  tableOrderingEnabled: null,
});

export const emptyOperations = (): OperationsDraft => ({
  branches: [],
  primaryHours: null,
  ordering: emptyOrdering(),
});

// ---------------------------------------------------------------- sanitizer

export type SanitizedOperations =
  { ok: true; value: OperationsDraft } | { ok: false; problems: string[] };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  [Object.prototype, null].includes(
    Object.getPrototypeOf(value) as object | null,
  );

function cleanText(
  value: unknown,
  path: string,
  cap: number,
  problems: string[],
): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    problems.push(`${path}: must be a string or null`);
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > cap) {
    problems.push(`${path}: too long`);
    return null;
  }
  return trimmed === '' ? null : trimmed;
}

function cleanBoolean(
  value: unknown,
  path: string,
  problems: string[],
): boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'boolean') {
    problems.push(`${path}: must be true, false or null`);
    return null;
  }
  return value;
}

/** Only shape and caps here; the schedule semantics (overlaps, equal times) are `parseSchedule`'s, in validation. */
function cleanHours(
  value: unknown,
  path: string,
  problems: string[],
): HoursDraft | null {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) {
    problems.push(`${path}: must be an object or null`);
    return null;
  }
  const unknown = Object.keys(value).filter(
    (key) => key !== 'mode' && key !== 'days',
  );
  for (const key of unknown) problems.push(`${path}.${key}: unknown field`);
  const mode = value.mode;
  if (!(HOURS_MODES as readonly unknown[]).includes(mode)) {
    problems.push(`${path}.mode: must be ALWAYS_OPEN or SCHEDULE`);
    return null;
  }
  const rawDays = value.days ?? [];
  if (!Array.isArray(rawDays) || rawDays.length > 7) {
    problems.push(`${path}.days: must be a list of at most 7 days`);
    return null;
  }
  const days: DayHoursInput[] = [];
  rawDays.forEach((rawDay: unknown, index) => {
    const dayPath = `${path}.days[${index}]`;
    if (!isPlainObject(rawDay)) {
      problems.push(`${dayPath}: must be an object`);
      return;
    }
    for (const key of Object.keys(rawDay)) {
      if (key !== 'day' && key !== 'intervals')
        problems.push(`${dayPath}.${key}: unknown field`);
    }
    const intervals = rawDay.intervals ?? [];
    if (
      typeof rawDay.day !== 'number' ||
      !Number.isInteger(rawDay.day) ||
      !Array.isArray(intervals) ||
      intervals.length > 4
    ) {
      problems.push(`${dayPath}: must be a weekday with at most 4 intervals`);
      return;
    }
    const cleaned: DayHoursInput['intervals'] = [];
    for (const interval of intervals as unknown[]) {
      if (
        !isPlainObject(interval) ||
        Object.keys(interval).some(
          (key) => key !== 'opens' && key !== 'closes',
        ) ||
        typeof interval.opens !== 'string' ||
        typeof interval.closes !== 'string' ||
        interval.opens.length > 5 ||
        interval.closes.length > 5
      ) {
        problems.push(`${dayPath}.intervals: must be {opens, closes} clocks`);
        return;
      }
      cleaned.push({ opens: interval.opens, closes: interval.closes });
    }
    days.push({ day: rawDay.day, intervals: cleaned });
  });
  return { mode: mode as OperationsHoursMode, days };
}

const BRANCH_TEXT: Record<string, number> = {
  name: 200,
  address: 500,
  phone: 40,
  timezone: 64,
};

function cleanBranches(
  value: unknown,
  problems: string[],
): OperationsBranchDraft[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_STORED_BRANCHES) {
    problems.push(
      `details.operations.branches: must be a list of at most ${MAX_STORED_BRANCHES} branches`,
    );
    return [];
  }
  const seen = new Set<string>();
  const out: OperationsBranchDraft[] = [];
  (value as unknown[]).forEach((raw, index) => {
    const path = `details.operations.branches[${index}]`;
    if (!isPlainObject(raw)) {
      problems.push(`${path}: must be an object`);
      return;
    }
    const branch: OperationsBranchDraft = {
      key: '',
      name: null,
      address: null,
      phone: null,
      timezone: null,
      hours: null,
    };
    for (const [field, fieldValue] of Object.entries(raw)) {
      if (field === 'key') {
        if (typeof fieldValue !== 'string' || !KEY_PATTERN.test(fieldValue)) {
          problems.push(`${path}.key: must be 1-40 letters, digits, - or _`);
        } else if (seen.has(fieldValue)) {
          problems.push(`${path}.key: duplicate`);
        } else {
          seen.add(fieldValue);
          branch.key = fieldValue;
        }
      } else if (field === 'hours') {
        branch.hours = cleanHours(fieldValue, `${path}.hours`, problems);
      } else if (Object.hasOwn(BRANCH_TEXT, field)) {
        (branch as unknown as Record<string, unknown>)[field] = cleanText(
          fieldValue,
          `${path}.${field}`,
          BRANCH_TEXT[field],
          problems,
        );
      } else {
        problems.push(`${path}.${field}: unknown field`);
      }
    }
    if (
      branch.key === '' &&
      !problems.some((p) => p.startsWith(`${path}.key`))
    ) {
      problems.push(`${path}.key: required`);
    }
    out.push(branch);
  });
  return out;
}

function patchOrdering(
  raw: unknown,
  current: OperationsOrderingDraft,
  problems: string[],
): OperationsOrderingDraft {
  const path = 'details.operations.ordering';
  if (!isPlainObject(raw)) {
    problems.push(`${path}: must be an object`);
    return current;
  }
  const next = { ...current };
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'destination') {
      if (
        value !== null &&
        !(ORDER_DESTINATIONS as readonly unknown[]).includes(value)
      ) {
        problems.push(
          `${path}.destination: must be DASHBOARD, WHATSAPP or null`,
        );
      } else {
        next.destination = (value as OrderDestination | null) ?? null;
      }
    } else if (
      key === 'pickupEnabled' ||
      key === 'deliveryEnabled' ||
      key === 'tableOrderingEnabled'
    ) {
      next[key] = cleanBoolean(value, `${path}.${key}`, problems);
    } else {
      problems.push(`${path}.${key}: unknown field`);
    }
  }
  return next;
}

/**
 * Sanitizes a PATCH of `details.operations` over the stored value: `branches` and `primaryHours` are replaced as a
 * whole (the console always sends the full list), `ordering` is merged key by key. An unknown key refuses the write.
 */
export function sanitizeOperationsPatch(
  raw: unknown,
  current: OperationsDraft,
): SanitizedOperations {
  if (!isPlainObject(raw)) {
    return { ok: false, problems: ['details.operations: must be an object'] };
  }
  const problems: string[] = [];
  const next: OperationsDraft = {
    branches: current.branches,
    primaryHours: current.primaryHours,
    ordering: current.ordering,
  };
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'branches') next.branches = cleanBranches(value, problems);
    else if (key === 'primaryHours')
      next.primaryHours = cleanHours(
        value,
        'details.operations.primaryHours',
        problems,
      );
    else if (key === 'ordering')
      next.ordering = patchOrdering(value, current.ordering, problems);
    else problems.push(`details.operations.${key}: unknown field`);
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, value: next };
}

/** Reads a stored value (it was sanitized on write); anything unexpected falls back to the empty draft parts. */
export function readOperations(stored: unknown): OperationsDraft {
  if (!isPlainObject(stored)) return emptyOperations();
  const sink: string[] = [];
  const branches = cleanBranches(stored.branches, sink);
  const ordering = isPlainObject(stored.ordering)
    ? patchOrdering(stored.ordering, emptyOrdering(), [])
    : emptyOrdering();
  return {
    branches,
    primaryHours: cleanHours(stored.primaryHours, 'primaryHours', []),
    ordering,
  };
}

// ---------------------------------------------------------------- validation

/** A stable code; `branch` is the draft row's `key` for a per-branch problem. */
export interface OperationsProblem {
  code: OperationsProblemCode;
  branch?: string;
}

export type OperationsProblemCode =
  | 'OPS_BRANCH_LIMIT_EXCEEDED'
  | 'OPS_BRANCH_NAME_INVALID'
  | 'OPS_BRANCH_ADDRESS_TOO_LONG'
  | 'OPS_BRANCH_PHONE_INVALID'
  | 'OPS_BRANCH_TIMEZONE_INVALID'
  | 'OPS_BRANCH_HOURS_INVALID'
  | 'OPS_BRANCH_HOURS_SCHEDULE_EMPTY'
  | 'OPS_PRIMARY_HOURS_INVALID'
  | 'OPS_PRIMARY_HOURS_SCHEDULE_EMPTY'
  | 'OPS_WHATSAPP_NUMBER_REQUIRED';

/** The result of the existing schedule rules for one draft: null = fine. */
function hoursProblem(hours: HoursDraft | null): 'INVALID' | 'EMPTY' | null {
  if (hours === null || hours.mode === 'ALWAYS_OPEN') return null;
  const parsed = parseSchedule(hours.days);
  if (typeof parsed === 'string') return 'INVALID';
  return parsed.length === 0 ? 'EMPTY' : null;
}

/** Normalizes a branch phone the way the restaurant contact phone is; null for blank, undefined when invalid. */
export function normalizeBranchPhone(
  value: string | null,
): string | null | undefined {
  if (value === null) return null;
  try {
    return normalizePhone('phone', value);
  } catch (error) {
    if (error instanceof ContactValidationError) return undefined;
    throw error;
  }
}

export type WhatsappNumberState =
  | { state: 'VALID'; number: string }
  | { state: 'MISSING' }
  | { state: 'INVALID' };

/** The recorded WhatsApp number as provisioning writes `Restaurant.whatsappNumber` (international, normalized). */
export function whatsappNumberState(raw: string | null): WhatsappNumberState {
  if (raw === null || raw.trim() === '') return { state: 'MISSING' };
  try {
    const number = normalizePhone('whatsapp', raw);
    return number === null ? { state: 'MISSING' } : { state: 'VALID', number };
  } catch (error) {
    if (error instanceof ContactValidationError) return { state: 'INVALID' };
    throw error;
  }
}

export interface OperationsContext {
  /** null = no usable package yet (mode step incomplete / archived): ordering cannot be evaluated. */
  features: FeatureMap | null;
  restaurantWhatsapp: string | null;
}

/** Step validation of the branches / operations step. An empty array means nothing is wrong (an empty draft is fine). */
export function validateOperations(
  operations: OperationsDraft,
  context: OperationsContext,
): OperationsProblem[] {
  const problems: OperationsProblem[] = [];
  if (operations.branches.length > branchLimitFor(context.features)) {
    problems.push({ code: 'OPS_BRANCH_LIMIT_EXCEEDED' });
  }
  for (const branch of operations.branches) {
    const at = { branch: branch.key };
    const name = branch.name ?? '';
    if (
      name.length < PROVISION_LIMITS.branchNameMin ||
      name.length > PROVISION_LIMITS.branchNameMax
    ) {
      problems.push({ code: 'OPS_BRANCH_NAME_INVALID', ...at });
    }
    if ((branch.address ?? '').length > MAX_ADDRESS) {
      problems.push({ code: 'OPS_BRANCH_ADDRESS_TOO_LONG', ...at });
    }
    if (normalizeBranchPhone(branch.phone) === undefined) {
      problems.push({ code: 'OPS_BRANCH_PHONE_INVALID', ...at });
    }
    if (branch.timezone !== null && !isValidTimezone(branch.timezone)) {
      problems.push({ code: 'OPS_BRANCH_TIMEZONE_INVALID', ...at });
    }
    const hours = hoursProblem(branch.hours);
    if (hours === 'INVALID')
      problems.push({ code: 'OPS_BRANCH_HOURS_INVALID', ...at });
    if (hours === 'EMPTY')
      problems.push({ code: 'OPS_BRANCH_HOURS_SCHEDULE_EMPTY', ...at });
  }
  const primary = hoursProblem(operations.primaryHours);
  if (primary === 'INVALID')
    problems.push({ code: 'OPS_PRIMARY_HOURS_INVALID' });
  if (primary === 'EMPTY')
    problems.push({ code: 'OPS_PRIMARY_HOURS_SCHEDULE_EMPTY' });

  if (context.features) {
    const decision = decideOrdering(
      operations.ordering,
      context.features,
      context.restaurantWhatsapp,
    );
    // The operator picked WhatsApp for a package that allows both, but there is no usable number to send orders to.
    if (decision.choiceAvailable === false && decision.whatsappChoiceBlocked) {
      problems.push({ code: 'OPS_WHATSAPP_NUMBER_REQUIRED' });
    }
  }
  return problems;
}

// ---------------------------------------------------------------- ordering decision

export type OrderingWarning =
  | 'WHATSAPP_NUMBER_MISSING'
  | 'WHATSAPP_NUMBER_INVALID'
  | 'NO_ORDER_DESTINATION';

export interface OrderingDecision {
  /** What the chosen package allows (the authoritative `FeatureMap`). */
  entitlements: { dashboard: boolean; whatsapp: boolean; table: boolean };
  whatsappNumber: 'VALID' | 'MISSING' | 'INVALID';
  /** Where Pickup / Delivery orders will go once provisioned. */
  routing: 'DASHBOARD' | 'WHATSAPP' | 'NONE';
  /** The operator may choose between Dashboard and WhatsApp (both entitled and a valid number exists). */
  choiceAvailable: boolean;
  /** The stored choice is WhatsApp although it cannot be applied because the number is missing / invalid. */
  whatsappChoiceBlocked: boolean;
  /** Exactly what provisioning writes; null leaves the database default. */
  switches: {
    whatsappOrderingEnabled: boolean;
    pickupEnabled: boolean | null;
    deliveryEnabled: boolean | null;
    tableOrderingEnabled: boolean | null;
  };
  /** What a Guest will be able to do, from the existing `effectiveOrdering`. */
  effective: ReturnType<typeof effectiveOrdering>;
  warnings: OrderingWarning[];
}

/** The feature map of a package that was loaded from the database (a new restaurant has no overrides). */
export const featuresOfPackage = (
  packageFeatureKeys: ReadonlyArray<string>,
): FeatureMap => resolveFeatures([], packageFeatureKeys);

/**
 * Product-policy default (Onboarding V2, requirement 4). WhatsApp ordering diverts Pickup / Delivery orders from the
 * dashboard to WhatsApp (existing contract), so it is never switched on silently when the dashboard can already
 * receive them:
 * - WhatsApp entitled + valid number + DASHBOARD_ORDERING NOT entitled: switched on (otherwise Pickup / Delivery
 *   would have no destination);
 * - both entitled + valid number: the operator chooses (default Dashboard = off);
 * - everything else (dashboard-only, menu-only, no / invalid number, WhatsApp not entitled): off.
 * Table ordering and the Pickup / Delivery switches are never forced: `effectiveOrdering` already ignores them when
 * the package does not allow the channel.
 */
export function decideOrdering(
  draft: OperationsOrderingDraft,
  features: FeatureMap,
  recordedWhatsapp: string | null,
): OrderingDecision {
  const number = whatsappNumberState(recordedWhatsapp);
  const usable = features.WHATSAPP_ORDERING && number.state === 'VALID';
  const both = features.DASHBOARD_ORDERING && features.WHATSAPP_ORDERING;

  let whatsappOn = false;
  if (usable && !features.DASHBOARD_ORDERING) whatsappOn = true;
  if (usable && both) whatsappOn = draft.destination === 'WHATSAPP';

  const switches = {
    whatsappOrderingEnabled: whatsappOn,
    pickupEnabled: draft.pickupEnabled,
    deliveryEnabled: draft.deliveryEnabled,
    tableOrderingEnabled: draft.tableOrderingEnabled,
  };
  const stored: OrderingSwitches = {
    pickupEnabled: switches.pickupEnabled ?? true,
    deliveryEnabled: switches.deliveryEnabled ?? true,
    tableOrderingEnabled: switches.tableOrderingEnabled ?? true,
    whatsappOrderingEnabled: whatsappOn,
    whatsappNumber: number.state === 'VALID' ? number.number : null,
  };
  const effective = effectiveOrdering(stored, features);

  const warnings: OrderingWarning[] = [];
  if (features.WHATSAPP_ORDERING && number.state === 'MISSING')
    warnings.push('WHATSAPP_NUMBER_MISSING');
  if (features.WHATSAPP_ORDERING && number.state === 'INVALID')
    warnings.push('WHATSAPP_NUMBER_INVALID');
  if (!features.DASHBOARD_ORDERING && !usable)
    warnings.push('NO_ORDER_DESTINATION');

  return {
    entitlements: {
      dashboard: features.DASHBOARD_ORDERING,
      whatsapp: features.WHATSAPP_ORDERING,
      table: features.TABLE_ORDERING,
    },
    whatsappNumber: number.state,
    routing: whatsappOn
      ? 'WHATSAPP'
      : features.DASHBOARD_ORDERING
        ? 'DASHBOARD'
        : 'NONE',
    choiceAvailable: usable && both,
    whatsappChoiceBlocked: both && !usable && draft.destination === 'WHATSAPP',
    switches,
    effective,
    warnings,
  };
}
