import {
  applyReadToChecks,
  pruneOrderFeedback,
  type OrderFeedback,
  type OrderPendingCheck,
} from '../orders/handoff-recovery.ts';
import type { OrderStatus } from '../orders/types.ts';

/**
 * The Tables workspace's memory of order transitions made from the session
 * drawer whose result is not settled: a write whose outcome is unknown, or a
 * conflict whose real state is still being re-read. It is the SAME recovery
 * the Orders page uses (`lib/orders/handoff-recovery.ts` decides what each read
 * means); this file only gives it a home that outlives the drawer, because the
 * drawer unmounts when Staff switch sessions or close it while a write is
 * still unresolved.
 *
 * One instance is owned by `TablesWorkspace` (plain component state, no global
 * store) and handed to the drawer. Nothing here ever repeats a write.
 */
export interface SessionOrderCheck extends OrderPendingCheck {
  /** A session detail read answers only for the orders of its own session. */
  sessionId: string;
}

export interface SessionOrderRecoverySnapshot {
  checks: Readonly<Record<string, SessionOrderCheck>>;
  feedback: Readonly<Record<string, OrderFeedback>>;
}

export interface SessionOrderRecovery {
  /** Numbers a detail read at its START: only a read numbered after a failure may answer for it. */
  startRead(): { seq: number; startedAt: number };
  /** Blocks the order until a later read answers for it. `kind` is a conflict or an unknown outcome. */
  record(input: Omit<SessionOrderCheck, 'afterRead' | 'recordedAt'>): void;
  /** Applies one successful session detail read (`statuses`: the orders that read listed). */
  applyRead(
    sessionId: string,
    read: { seq: number; startedAt: number },
    statuses: ReadonlyMap<string, OrderStatus>,
  ): void;
  /** Drops notices about settled orders (the drawer closed); anything still unresolved is kept. */
  dismissSettled(): void;
  getSnapshot(): SessionOrderRecoverySnapshot;
  subscribe(listener: () => void): () => void;
}

const EMPTY: SessionOrderRecoverySnapshot = { checks: {}, feedback: {} };

export function createSessionOrderRecovery(now: () => number = Date.now): SessionOrderRecovery {
  let readSeq = 0;
  let snapshot = EMPTY;
  const listeners = new Set<() => void>();
  const publish = (next: SessionOrderRecoverySnapshot) => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };

  return {
    startRead() {
      return { seq: ++readSeq, startedAt: now() };
    },
    record(input) {
      const check: SessionOrderCheck = { ...input, afterRead: readSeq, recordedAt: now() };
      publish({
        checks: { ...snapshot.checks, [check.orderId]: check },
        feedback: {
          ...snapshot.feedback,
          [check.orderId]: { kind: check.kind === 'conflict' ? 'conflict' : 'checking', status: check.from },
        },
      });
    },
    applyRead(sessionId, read, statuses) {
      if (snapshot === EMPTY) return;
      const update = applyReadToChecks(snapshot.checks, {
        ...read,
        statuses,
        covers: (check) => check.sessionId === sessionId,
      });
      const feedback: Record<string, OrderFeedback> = { ...snapshot.feedback };
      for (const orderId of update.clear) delete feedback[orderId];
      Object.assign(feedback, update.feedback);
      const pruned = pruneOrderFeedback(feedback, statuses, new Set(Object.keys(update.pending)));
      if (Object.keys(update.pending).length === 0 && Object.keys(pruned).length === 0) return publish(EMPTY);
      publish({ checks: update.pending, feedback: pruned });
    },
    dismissSettled() {
      const feedback: Record<string, OrderFeedback> = {};
      for (const [orderId, notice] of Object.entries(snapshot.feedback)) {
        if (snapshot.checks[orderId]) feedback[orderId] = notice;
      }
      if (Object.keys(feedback).length === Object.keys(snapshot.feedback).length) return;
      publish(Object.keys(snapshot.checks).length === 0 ? EMPTY : { checks: snapshot.checks, feedback });
    },
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
