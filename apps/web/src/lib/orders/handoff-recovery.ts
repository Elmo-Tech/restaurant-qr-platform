import { ApiError } from '../api/errors.ts';
import type { OrderStatus } from './types.ts';

/**
 * Phase 4.1: the pure rules behind the Orders workspace's mutation recovery.
 * No React, no network: the workspace owns timing and requests, these
 * functions only decide what a result means. It follows the Kitchen Board's
 * recovery pattern (`lib/kitchen/board-state.ts`) but is deliberately typed on
 * `OrderStatus` alone, so Orders never depends on Kitchen-specific types.
 * The Backend (`PATCH .../orders/{id}/status`) stays the only authority on
 * transitions; nothing here ever repeats a write.
 */

/** Client-side bounds on a request. Reaching one means "no answer", never "refused". */
export const ORDERS_READ_TIMEOUT_MS = 10_000;
export const ORDERS_ACTION_TIMEOUT_MS = 15_000;
/**
 * A write whose outcome is unknown may still be applied by the server after the
 * client stopped waiting. A read that merely shows the old status is therefore
 * NOT proof it never committed: only a read that STARTED at least this long after
 * the failure can release the order, and even then the outcome stays "unconfirmed".
 */
export const UNKNOWN_OUTCOME_SETTLE_MS = ORDERS_ACTION_TIMEOUT_MS + 5_000;

/**
 * What a failed status change means:
 * - `unauthenticated`: the session ended -- use the existing login recovery.
 * - `conflict`: the server state differs from what was shown. Covers BOTH
 *   `ORDER_STATUS_CHANGED` (stale `expectedStatus`) and `ORDER_INVALID_TRANSITION`
 *   (the Backend validates the transition before `expectedStatus`, so the usual
 *   "someone already served it" race answers with the latter), and a vanished
 *   (`ORDER_NOT_FOUND`) order. Nothing was applied by this request.
 * - `denied`: this account may not make the change. Nothing was applied.
 * - `rejected`: any other definite refusal (4xx). Nothing was applied.
 * - `unknown`: no reliable answer -- network failure, a client timeout or abort, a
 *   `408`, or a gateway / server error. The change may or may not be saved.
 */
export type OrderActionFailure = 'unauthenticated' | 'conflict' | 'denied' | 'rejected' | 'unknown';

const HTTP_REQUEST_TIMEOUT = 408;

export function classifyOrderActionError(error: unknown): OrderActionFailure {
  // Includes `AbortSignal.timeout()`'s TimeoutError and any other abort or network failure.
  if (!(error instanceof ApiError)) return 'unknown';
  if (error.status === 401 || error.code === 'UNAUTHENTICATED') return 'unauthenticated';
  if (error.status === HTTP_REQUEST_TIMEOUT) return 'unknown';
  if (error.status === 409 || error.code === 'ORDER_NOT_FOUND') return 'conflict';
  if (error.status === 403) return 'denied';
  if (error.status >= 400 && error.status < 500) return 'rejected';
  return 'unknown';
}

/**
 * An order whose shown state is known to be out of date (or whose last write
 * has an unknown outcome). Its actions stay blocked until a read that STARTED
 * after `afterRead` answers for it -- an older in-flight read cannot vouch.
 */
export interface OrderPendingCheck {
  orderId: string;
  /** The order's Branch: absence from a read only counts when that read covered it. */
  branchId: string;
  from: OrderStatus;
  to: OrderStatus;
  kind: 'conflict' | 'unknown';
  /** Read number current when the failure was recorded; only a later read may answer. */
  afterRead: number;
  /** `Date.now()` of the failure, for the unknown-outcome settle window. */
  recordedAt: number;
}

export type CheckOutcome =
  /** The status is `to`: the move happened (for `unknown`: it is now confirmed). */
  | 'applied'
  /** The status is neither where it was nor where this write aimed. */
  | 'changedElsewhere'
  /** `conflict` and the status is back at `from`: simply the latest state. */
  | 'refreshed'
  /** `unknown`, still at `from` after the settle window: NOT proof the write never landed. */
  | 'unconfirmed'
  /** The read covered the order's Branch and it is not there any more. */
  | 'gone';

export type CheckResolution =
  | { state: 'pending'; unchanged: boolean }
  | { state: 'resolved'; outcome: CheckOutcome };

/**
 * Decides whether one read answers a pending check. `observed` is the order's
 * status in a read that covered it, or `null` when that read covered its Branch
 * but did not list it. The caller never calls this for a read that did not cover
 * the order's Branch.
 */
export function resolveOrderCheck(
  check: OrderPendingCheck,
  observed: OrderStatus | null,
  read: { seq: number; startedAt: number },
): CheckResolution {
  if (read.seq <= check.afterRead) return { state: 'pending', unchanged: false };
  if (observed === null) return { state: 'resolved', outcome: 'gone' };
  if (observed === check.to) {
    return { state: 'resolved', outcome: check.kind === 'conflict' ? 'changedElsewhere' : 'applied' };
  }
  if (observed !== check.from) return { state: 'resolved', outcome: 'changedElsewhere' };
  // Still where it was. A definite conflict means the state moved and came back: just the latest state.
  if (check.kind === 'conflict') return { state: 'resolved', outcome: 'refreshed' };
  // Unknown outcome: an unchanged status early on proves nothing, the write may still land.
  if (read.startedAt >= check.recordedAt + UNKNOWN_OUTCOME_SETTLE_MS) {
    return { state: 'resolved', outcome: 'unconfirmed' };
  }
  return { state: 'pending', unchanged: true };
}

/**
 * Feedback attached to one order. It lasts while the order stays in `status`:
 * a notice about a state that no longer exists is dropped (`pruneOrderFeedback`).
 */
export interface OrderFeedback {
  kind:
    | 'checking' // unknown outcome, waiting for a read
    | 'stillSame' // unknown outcome, a read still shows the old status
    | 'applied'
    | 'changedElsewhere'
    | 'conflict' // a definite conflict, state being re-read
    | 'conflictResolved' // that conflict is answered: the order is now in another status
    | 'unconfirmed'
    | 'gone'
    | 'failed'; // a definite refusal (denied / rejected): nothing was applied
  status: OrderStatus;
  /** Already-localized text for `failed` (the refusal's own message). */
  message?: string;
  /** For `stillSame`: when the read that showed it started (display only). */
  observedAt?: number;
}

/**
 * Drops notices that describe a state that no longer exists. `keep` lists orders
 * whose notice must stay regardless (they still have a pending check).
 */
export function pruneOrderFeedback(
  feedback: Readonly<Record<string, OrderFeedback>>,
  statusById: ReadonlyMap<string, OrderStatus>,
  keep: ReadonlySet<string> = new Set(),
): Record<string, OrderFeedback> {
  const kept: Record<string, OrderFeedback> = {};
  for (const [orderId, notice] of Object.entries(feedback)) {
    const current = statusById.get(orderId);
    // Keep when still in the same status, or when it left the (possibly filtered) list: the notice may be all that explains it.
    if (keep.has(orderId) || current === undefined || current === notice.status) kept[orderId] = notice;
  }
  return kept;
}

/** Applies one read to every pending check it can answer. Pure: returns the new maps. */
export interface ReadObservation<C extends OrderPendingCheck = OrderPendingCheck> {
  seq: number;
  startedAt: number;
  /** Statuses of the orders this read returned. */
  statuses: ReadonlyMap<string, OrderStatus>;
  /**
   * Whether this read could have listed the checked order: a list read covers its
   * Branch (all Branches, or exactly one); a detail read covers that one order.
   * A check the read did not cover is left untouched -- absence is no answer.
   */
  covers: (check: C) => boolean;
}

export interface ChecksUpdate<C extends OrderPendingCheck = OrderPendingCheck> {
  pending: Record<string, C>;
  /** Feedback to set (replaces that order's current notice). */
  feedback: Record<string, OrderFeedback>;
  /** Orders whose waiting / conflict notice is now moot and must be removed. */
  clear: string[];
}

export function applyReadToChecks<C extends OrderPendingCheck = OrderPendingCheck>(
  pending: Readonly<Record<string, C>>,
  read: ReadObservation<C>,
): ChecksUpdate<C> {
  const next: ChecksUpdate<C> = { pending: {}, feedback: {}, clear: [] };
  for (const check of Object.values(pending)) {
    if (!read.covers(check)) {
      next.pending[check.orderId] = check;
      continue;
    }
    const observed = read.statuses.get(check.orderId) ?? null;
    const resolution = resolveOrderCheck(check, observed, read);
    if (resolution.state === 'pending') {
      next.pending[check.orderId] = check;
      if (resolution.unchanged && observed !== null) {
        next.feedback[check.orderId] = { kind: 'stillSame', status: observed, observedAt: read.startedAt };
      }
      continue;
    }
    switch (resolution.outcome) {
      case 'applied':
        next.feedback[check.orderId] = { kind: 'applied', status: observed ?? check.to };
        break;
      case 'changedElsewhere':
        next.feedback[check.orderId] = {
          kind: check.kind === 'conflict' ? 'conflictResolved' : 'changedElsewhere',
          status: observed ?? check.from,
        };
        break;
      case 'unconfirmed':
        next.feedback[check.orderId] = { kind: 'unconfirmed', status: observed ?? check.from };
        break;
      case 'refreshed':
        // The latest state is simply shown; no stale-looking warning is left behind.
        next.clear.push(check.orderId);
        break;
      case 'gone':
        next.feedback[check.orderId] = { kind: 'gone', status: check.from };
        break;
    }
  }
  return next;
}
