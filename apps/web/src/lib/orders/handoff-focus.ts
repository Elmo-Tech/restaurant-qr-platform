import type { HandoffQueue } from './handoff-queue.ts';
import type { OrderStatus } from './types.ts';

/**
 * Phase 4.3: the pure rules behind One-task Focus on a phone -- one Handoff
 * order on screen, a queue position, Previous / Next. No React, no network, and
 * nothing here changes a status: the status route, its `expectedStatus` guard
 * and every Phase 4.1 recovery rule stay exactly as they were.
 *
 * Same idea as the Kitchen's one-ticket focus, written for orders and sharing
 * no Kitchen types: the focused order is remembered by its stable id, never by
 * its position, so polling and re-sorting cannot move the focus; and an order
 * that changes under a finger never receives the tap meant for how it looked a
 * moment ago. The difference is deliberate: when the focused order is completed
 * (or changed) by someone else the screen does NOT jump to another order. It
 * stays on the changed order, explains what happened, and only an explicit
 * Previous / Next / Continue puts another order's action in reach.
 */

/**
 * After the focused order changes by the person's own action, or after they step to another order, its action
 * (and Previous / Next) stay disabled this long. It absorbs the second half of a double tap and a tap aimed at
 * what was on screen a moment ago.
 */
export const FOCUS_SETTLE_MS = 800;

export type HandoffActionGuard =
  | { kind: 'none' }
  /** A short pause on this order's actions after a step or the person's own change. */
  | { kind: 'settling'; orderId: string; until: number }
  /** Someone else (or an unconfirmed write) changed this order: its actions wait for an explicit "Continue". */
  | { kind: 'confirm'; orderId: string; generation: number };

export const NO_GUARD: HandoffActionGuard = { kind: 'none' };

/** What the screen tells the person about a focused order whose status changed while it was in focus. */
export interface HandoffFocusNotice {
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
  generation: number;
}

/** The queue as one sequence: READY orders first, then OUT_FOR_DELIVERY, each oldest-placed first. */
export function handoffSequenceIds(queue: HandoffQueue): string[] {
  return queue.groups.flatMap((group) => group.orders.map((order) => order.id));
}

export interface FocusNeighbours {
  /** 1-based position of the focused order in the queue, or null when it is not in the queue (any more). */
  position: number | null;
  total: number;
  previousId: string | null;
  nextId: string | null;
  /** The sequence to remember while the focused order is in it: where a departed order used to stand. */
  sequence: readonly string[];
}

/**
 * Where the focused order stands. While it is in the queue the neighbours are simply its
 * neighbours. Once it has left (served by someone else, say) `lastSequence` -- the queue as it
 * was while the order was still in it -- says where it stood: Next is the first later order that
 * is still in the queue, Previous the closest earlier one.
 */
export function focusNeighbours(
  lastSequence: readonly string[],
  focusedId: string,
  currentIds: readonly string[],
): FocusNeighbours {
  const at = currentIds.indexOf(focusedId);
  if (at !== -1) {
    return {
      position: at + 1,
      total: currentIds.length,
      previousId: currentIds[at - 1] ?? null,
      nextId: currentIds[at + 1] ?? null,
      sequence: currentIds,
    };
  }
  const present = new Set(currentIds);
  const was = lastSequence.indexOf(focusedId);
  if (was === -1) {
    return { position: null, total: currentIds.length, previousId: null, nextId: currentIds[0] ?? null, sequence: lastSequence };
  }
  let nextId: string | null = null;
  for (let index = was + 1; index < lastSequence.length && nextId === null; index += 1) {
    if (present.has(lastSequence[index])) nextId = lastSequence[index];
  }
  let previousId: string | null = null;
  for (let index = was - 1; index >= 0 && previousId === null; index -= 1) {
    if (present.has(lastSequence[index])) previousId = lastSequence[index];
  }
  return { position: null, total: currentIds.length, previousId, nextId, sequence: lastSequence };
}

/** The person stepped to / opened this order: a short pause on its action and on Previous / Next. */
export function settlingGuard(orderId: string, now: number): HandoffActionGuard {
  return { kind: 'settling', orderId, until: now + FOCUS_SETTLE_MS };
}

/**
 * The focused order's status changed while it was in focus. The person's own change only pauses
 * its (new) action briefly. A change they did not make is explained, and when the order still has
 * an action for this person that action waits for "Continue".
 */
export function guardForStatusChange(input: {
  orderId: string;
  own: boolean;
  /** The new status leaves this person an action (a read-only person, or a finished order, has none to protect). */
  hasAction: boolean;
  generation: number;
  now: number;
}): { guard: HandoffActionGuard; notice: boolean } {
  if (input.own) return { guard: settlingGuard(input.orderId, input.now), notice: false };
  return {
    guard: input.hasAction ? { kind: 'confirm', orderId: input.orderId, generation: input.generation } : NO_GUARD,
    notice: true,
  };
}

export type ActionHold = 'settling' | 'confirm';

/**
 * Whether a tap on `orderId`'s action (or on Previous / Next) is still held. Checked against the CURRENT
 * guard at tap time, not the one the screen was drawn from, so a gesture that lands after the screen changed
 * is refused instead of delivered. `null` means allowed.
 */
export function actionHold(guard: HandoffActionGuard, orderId: string, now: number): ActionHold | null {
  if (guard.kind === 'none') return null;
  if (guard.kind === 'confirm') return guard.orderId === orderId ? 'confirm' : null;
  return now < guard.until ? 'settling' : null;
}

/** "Continue": the person has seen the change, so the order's action is released. Only the guard that was shown can be released. */
export function acknowledgeGuard(
  guard: HandoffActionGuard,
  expected: { orderId: string; generation: number },
): HandoffActionGuard {
  return guard.kind === 'confirm' && guard.orderId === expected.orderId && guard.generation === expected.generation
    ? NO_GUARD
    : guard;
}

/** Releases a `settling` guard whose pause is over. */
export function releaseSettled(guard: HandoffActionGuard, now: number): HandoffActionGuard {
  return guard.kind === 'settling' && now >= guard.until ? NO_GUARD : guard;
}
