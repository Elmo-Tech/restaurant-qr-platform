import { ContactValidationError, normalizePhone } from './restaurant-contact';

/**
 * WHERE a Pickup / Delivery WhatsApp order is sent (routing). This is deliberately separate from
 * WHETHER the Platform can verify that WhatsApp received it (tracking, `WhatsappTrackingService`):
 * `WhatsappConnection` is one Evolution session per Restaurant, tied to the Restaurant's primary
 * number, so a Branch-specific number is routable but never receipt-verifiable.
 * See docs/02-technical/BRANCH_WHATSAPP_ROUTING.md.
 */
export type WhatsappRouteSource = 'BRANCH' | 'RESTAURANT';

export type WhatsappDestination =
  | { ok: true; number: string; source: WhatsappRouteSource }
  /**
   * No usable number. `source` says which number was consulted: a Branch number that exists but is
   * unusable never silently falls back to the Restaurant number (that would misroute the order).
   */
  | { ok: false; reason: 'MISSING' | 'INVALID'; source: WhatsappRouteSource };

export interface WhatsappDestinationInput {
  /** `Branch.whatsappNumber`, as stored (null/blank = no override). */
  branchNumber: string | null | undefined;
  /** `Restaurant.whatsappNumber`, as stored. */
  restaurantNumber: string | null | undefined;
}

/** Digits only, for comparing two numbers regardless of "+" or formatting. */
export function whatsappDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/** The same strict international validation the Restaurant contact uses; a Branch number must pass it. */
function validBranchNumber(raw: string): string | null {
  try {
    return normalizePhone('whatsapp', raw);
  } catch (error) {
    if (error instanceof ContactValidationError) return null;
    throw error;
  }
}

/**
 * The Restaurant's primary number was accepted before this feature and is used exactly as stored; it
 * is only refused when it cannot be a wa.me target at all (no 6-15 digit number).
 */
function usablePrimaryNumber(raw: string): boolean {
  return /^\d{6,15}$/.test(whatsappDigits(raw));
}

/**
 * Branch number if one is set, otherwise the Restaurant number; never anything else. Pure: the
 * caller supplies the values read from the authoritative, tenant-scoped Branch and Restaurant rows.
 */
export function resolveWhatsappDestination(
  input: WhatsappDestinationInput,
): WhatsappDestination {
  const branchRaw = input.branchNumber?.trim() ?? '';
  if (branchRaw !== '') {
    const normalized = validBranchNumber(branchRaw);
    return normalized
      ? { ok: true, number: normalized, source: 'BRANCH' }
      : { ok: false, reason: 'INVALID', source: 'BRANCH' };
  }
  const restaurantRaw = input.restaurantNumber?.trim() ?? '';
  if (restaurantRaw === '')
    return { ok: false, reason: 'MISSING', source: 'RESTAURANT' };
  if (!usablePrimaryNumber(restaurantRaw)) {
    return { ok: false, reason: 'INVALID', source: 'RESTAURANT' };
  }
  return { ok: true, number: restaurantRaw, source: 'RESTAURANT' };
}

/**
 * Whether orders sent to this destination can be receipt-verified: only the Restaurant's own
 * (connected) number can. A Branch number equal to the Restaurant number IS that number.
 */
export function isTrackableDestination(
  destinationNumber: string,
  restaurantNumber: string | null | undefined,
): boolean {
  const restaurantDigits = whatsappDigits(restaurantNumber);
  return (
    restaurantDigits !== '' &&
    whatsappDigits(destinationNumber) === restaurantDigits
  );
}

/** What Staff see for one Branch: the stored override and the number orders actually go to. */
export interface BranchWhatsappRoutingView {
  /** The Branch-specific number, or null when the Branch uses the Restaurant number. */
  override: string | null;
  /** The Restaurant's own number: what the Branch falls back to when its override is cleared. */
  restaurantNumber: string | null;
  /** The number a WhatsApp order from this Branch is sent to, or null when there is none. */
  effectiveNumber: string | null;
  source: WhatsappRouteSource | 'NONE';
  /**
   * The effective number IS the Restaurant primary number, whether inherited or typed on the Branch.
   * A Branch number equal to the primary keeps `source: BRANCH` (it is stored on the Branch) but is the
   * connected number, so it is trackable exactly like the fallback.
   */
  matchesRestaurantNumber: boolean;
  /**
   * `RESTAURANT_CONNECTION`: verified receipts are possible (when the Restaurant's WhatsApp
   * connection is linked). `NOT_CONNECTED`: orders are routed but can never be receipt-verified.
   * `NONE`: no destination.
   */
  tracking: 'RESTAURANT_CONNECTION' | 'NOT_CONNECTED' | 'NONE';
}

export function describeBranchWhatsappRouting(
  input: WhatsappDestinationInput,
): BranchWhatsappRoutingView {
  const override = input.branchNumber?.trim()
    ? input.branchNumber.trim()
    : null;
  const restaurantNumber = input.restaurantNumber?.trim()
    ? input.restaurantNumber.trim()
    : null;
  const destination = resolveWhatsappDestination(input);
  if (!destination.ok) {
    return {
      override,
      restaurantNumber,
      effectiveNumber: null,
      source: 'NONE',
      matchesRestaurantNumber: false,
      tracking: 'NONE',
    };
  }
  const matchesRestaurantNumber = isTrackableDestination(
    destination.number,
    input.restaurantNumber,
  );
  return {
    override,
    restaurantNumber,
    effectiveNumber: destination.number,
    source: destination.source,
    matchesRestaurantNumber,
    tracking: matchesRestaurantNumber
      ? 'RESTAURANT_CONNECTION'
      : 'NOT_CONNECTED',
  };
}

/** The number orders would go to, or null when there is none (missing or unusable). */
export function effectiveWhatsappNumber(
  input: WhatsappDestinationInput,
): string | null {
  const destination = resolveWhatsappDestination(input);
  return destination.ok ? destination.number : null;
}

/** Two effective destinations are the same destination when their digits match (null = no destination). */
export function sameWhatsappDestination(
  a: string | null,
  b: string | null,
): boolean {
  if (a === null || b === null) return a === b;
  return whatsappDigits(a) === whatsappDigits(b);
}

/**
 * The exact current -> next effective destination pair a Staff member confirmed (DEC-078). `null` = no
 * destination. A confirmation is bound to this pair, never to "any change".
 */
export interface ConfirmedWhatsappDestination {
  currentNumber: string | null;
  nextNumber: string | null;
}

export type DestinationChangeDecision =
  | { status: 'unchanged' }
  | { status: 'confirmed' }
  | {
      status: 'confirmation_required';
      /** The authoritative pair, read under lock, for the caller to show and re-confirm. */
      current: string | null;
      next: string | null;
    };

/**
 * Decides whether saving may proceed, comparing the AUTHORITATIVE effective destinations (read under lock
 * in the same transaction as the write):
 * - no change (compared by digits) -> `unchanged`: nothing to confirm, any supplied confirmation is ignored;
 * - a change whose confirmation names exactly this current AND next pair -> `confirmed`;
 * - anything else, including a confirmation for a pair that has since changed (another editor, or the
 *   Restaurant fallback changed) -> `confirmation_required` with the fresh pair.
 */
export function decideDestinationChange(input: {
  current: string | null;
  next: string | null;
  confirmed?: ConfirmedWhatsappDestination | null;
}): DestinationChangeDecision {
  if (sameWhatsappDestination(input.current, input.next)) {
    return { status: 'unchanged' };
  }
  const confirmed = input.confirmed;
  if (
    confirmed &&
    sameWhatsappDestination(confirmed.currentNumber, input.current) &&
    sameWhatsappDestination(confirmed.nextNumber, input.next)
  ) {
    return { status: 'confirmed' };
  }
  return {
    status: 'confirmation_required',
    current: input.current,
    next: input.next,
  };
}
