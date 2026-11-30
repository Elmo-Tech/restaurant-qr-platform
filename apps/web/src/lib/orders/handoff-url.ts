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
 */
const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export interface HandoffUrlState {
  handoff: boolean;
  /** A valid order id from `?order=`, only ever set in Handoff mode. */
  orderId: string | null;
  /** `?order=` was present in Handoff mode but is repeated or malformed: no order is opened. */
  invalidOrder: boolean;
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
): HandoffUrlState {
  const handoff = viewValues.length === 1 && viewValues[0] === HANDOFF_VIEW_VALUE;
  if (!handoff) return { handoff: false, orderId: null, invalidOrder: false };
  const present = orderValues.filter((value) => value !== '');
  if (present.length === 0) return { handoff: true, orderId: null, invalidOrder: false };
  if (present.length > 1 || !isValidOrderId(present[0])) {
    return { handoff: true, orderId: null, invalidOrder: true };
  }
  return { handoff: true, orderId: present[0], invalidOrder: false };
}

/** The same parse for a `URLSearchParams` (browser) -- `getAll` keeps repeated keys visible. */
export function parseHandoffSearchParams(params: Pick<URLSearchParams, 'getAll'>): HandoffUrlState {
  return parseHandoffUrl(params.getAll('view'), params.getAll('order'));
}

export interface HandoffUrlTarget {
  /** `false` leaves Handoff mode (drops `view` and `order`). */
  handoff: boolean;
  orderId: string | null;
}

/** The query string that expresses `target`, keeping every unrelated parameter (`status`, `sort`) as it was. */
export function handoffSearch(currentSearch: string, target: HandoffUrlTarget): string {
  const params = new URLSearchParams(currentSearch);
  params.delete('view');
  params.delete('order');
  if (target.handoff) {
    params.set('view', HANDOFF_VIEW_VALUE);
    if (target.orderId !== null) params.set('order', target.orderId);
  }
  const query = params.toString();
  return query === '' ? '' : `?${query}`;
}
