/**
 * Phase 4.2: the Handoff mode lives inside the Orders route as
 * `?view=handoff` (optionally `&order=<id>`). Every value is validated here --
 * on the server for the first render and again in the browser for history
 * navigation -- so a hand-edited URL can only fall back to the normal Orders
 * workspace or to "no order open", never reach the API with a malformed id.
 */
export const HANDOFF_VIEW_VALUE = 'handoff';

/**
 * Real Order ids are UUIDs; the pattern is deliberately a bounded safe
 * alphabet rather than a UUID check, so it also rejects anything that could
 * change the request path (`/`, `.`, `?`, `%`, whitespace) without tying the
 * web to the id format. Whether the order exists, belongs to this Restaurant
 * and is in an authorized Branch is the Backend's decision (404 otherwise).
 * The same alphabet guards `?branch=`, which is additionally checked against the
 * Memberships' own Branch list (`resolveHandoffBranch`) before it is ever used.
 */
const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface HandoffUrlState {
  handoff: boolean;
  /** A valid order id from `?order=`, only ever set in Handoff mode. */
  orderId: string | null;
  /** `?order=` was present in Handoff mode but is repeated or malformed: no order is opened. */
  invalidOrder: boolean;
  /**
   * The Branch scope of the queue (`?branch=<id>`), syntactically valid only: whether this member may use it is
   * decided by `resolveHandoffBranch`. `null` = all branches. Branch is part of the URL so that browser history
   * restores the Branch scope together with the order that was open in it.
   */
  branchId: string | null;
}

export function isValidOrderId(value: string): boolean {
  return ORDER_ID_PATTERN.test(value);
}

/**
 * @param viewValues  every `view` value in the query string (a repeated key is ambiguous, so not Handoff)
 * @param orderValues every `order` value in the query string
 */
export function parseHandoffUrl(
  viewValues: readonly string[],
  orderValues: readonly string[],
  branchValues: readonly string[] = [],
): HandoffUrlState {
  const handoff = viewValues.length === 1 && viewValues[0] === HANDOFF_VIEW_VALUE;
  if (!handoff) return { handoff: false, orderId: null, invalidOrder: false, branchId: null };
  const branches = branchValues.filter((value) => value !== '');
  const branchId = branches.length === 1 && isValidOrderId(branches[0]) ? branches[0] : null;
  const present = orderValues.filter((value) => value !== '');
  if (present.length === 0) return { handoff: true, orderId: null, invalidOrder: false, branchId };
  if (present.length > 1 || !isValidOrderId(present[0])) {
    return { handoff: true, orderId: null, invalidOrder: true, branchId };
  }
  return { handoff: true, orderId: present[0], invalidOrder: false, branchId };
}

/**
 * The Branch scope a URL may select: only a Branch this Membership is authorized for (`/auth/me` already scopes the
 * list), otherwise `null` = all of the member's branches. An unknown, foreign or malformed id never reaches the API.
 */
export function resolveHandoffBranch(
  branchId: string | null,
  authorizedBranches: readonly { id: string }[],
): string | null {
  return branchId !== null && authorizedBranches.some((branch) => branch.id === branchId) ? branchId : null;
}

/** The same parse for a `URLSearchParams` (browser) -- `getAll` keeps repeated keys visible. */
export function parseHandoffSearchParams(params: Pick<URLSearchParams, 'getAll'>): HandoffUrlState {
  return parseHandoffUrl(params.getAll('view'), params.getAll('order'), params.getAll('branch'));
}

export interface HandoffUrlTarget {
  /** `false` leaves Handoff mode (drops `view`, `branch` and `order`). */
  handoff: boolean;
  orderId: string | null;
  /** The Branch scope; `null` = all branches (no `branch` parameter). Ignored when leaving Handoff mode. */
  branchId?: string | null;
}

/** The query string that expresses `target`, keeping every unrelated parameter (`status`, `sort`) as it was. */
export function handoffSearch(currentSearch: string, target: HandoffUrlTarget): string {
  const params = new URLSearchParams(currentSearch);
  params.delete('view');
  params.delete('order');
  params.delete('branch');
  if (target.handoff) {
    params.set('view', HANDOFF_VIEW_VALUE);
    if (target.branchId) params.set('branch', target.branchId);
    if (target.orderId !== null) params.set('order', target.orderId);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}
