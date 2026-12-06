import { ApiError } from '../api/errors.ts';

/**
 * Phase 6A-7 -- the reorder coordination rules of the Staff Menu workspace, as a pure module.
 *
 * Before this module the workspace sent one `PUT .../order` per move, with no lock: two fast moves produced two
 * overlapping writes whose answers could arrive in any order, and a write that was still running when the User
 * changed Menu or Category still touched the list that was on screen afterwards.
 *
 * The rules are here, without React, so they can be unit-tested:
 *
 * - **One write per scope at a time.** `begin` is the synchronous lock: it is called from the event handler, so
 *   two taps in the same tick cannot both start a write. The lock lives in this object, not in React state, because
 *   state lags a render behind (the same reason the availability writes keep a ref).
 * - **A move made while a write runs is not lost.** The newest order is queued and sent as soon as the running
 *   write finishes -- never as a second, overlapping write.
 * - **A write that lost its scope is not applied.** When the User navigates to another Menu or Category while a
 *   write runs, the write is marked stale: its late answer is dropped and the list on screen is left alone.
 * - **Every failure ends in an authoritative reload.** A failed or uncertain write leaves the UI with the
 *   Backend's order, not with the optimistic guess.
 * - **The scope stays locked until that reload has succeeded.** After a failed write the list on screen is a guess,
 *   so no new reorder may be built on it: the lock moves from the write to the *recovery* and is released only by
 *   `endRecovery`. A recovery whose read fails stays locked (`failed`) until a Retry of the READ -- never of the
 *   write -- succeeds.
 */

/** The list a reorder write belongs to. Two lists are independent: a Menu's Categories and one Category's Products. */
export type ReorderScope = string;

/** One reorder write in flight. */
export interface ReorderWrite {
  /** The scope the write belongs to. */
  scope: ReorderScope;
  /** Monotonic id: only the newest write of a scope may apply its result. */
  id: number;
}

/** The scope key of a Menu's Category order. */
export function menuReorderScope(menuId: string): ReorderScope {
  return `menu:${menuId}`;
}

/** The scope key of one Category's Product order. */
export function categoryReorderScope(categoryId: string): ReorderScope {
  return `category:${categoryId}`;
}

interface ScopeState {
  /** The write in flight for this scope, if any. */
  write: ReorderWrite | null;
  /** True once the scope changed under a running write: its answer must not be applied. */
  stale: boolean;
  /** The newest order the User asked for while a write was running. */
  queued: string[] | null;
  /** The authoritative reload that follows a failed or uncertain write; the scope is locked while it is set. */
  recovery: ReorderRecovery | null;
}

/** `reading`: the authoritative read is running. `failed`: it failed -- the list on screen cannot be trusted. */
export type ReorderRecovery = 'reading' | 'failed';

/**
 * What a list on screen is doing about its order, for the controls and the messages. Every phase locks the controls:
 * `saving` (a write is running), `recovering` (its authoritative reload is running) and `recovery-failed` (the reload
 * failed; the list says so and offers a Retry of the read).
 */
export type ReorderPhase = 'saving' | 'recovering' | 'recovery-failed';

export interface ReorderCoordinator {
  /**
   * Starts a write for `scope`. Returns `null` when a write of that scope is already in flight -- the
   * synchronous lock -- or while its recovery has not completed (`isLocked`). The caller then queues the order
   * (write in flight) or refuses the move (recovery) instead of sending a second write.
   */
  begin(scope: ReorderScope): ReorderWrite | null;
  /** True while a write of `scope` is in flight. */
  isBusy(scope: ReorderScope): boolean;
  /** True while any write is in flight or any scope is recovering. */
  isAnyBusy(): boolean;
  /** True while a write of `scope` is in flight or its recovery has not completed: no new write may be built. */
  isLocked(scope: ReorderScope): boolean;
  /** The recovery state of `scope`, if it has one. */
  recoveryOf(scope: ReorderScope): ReorderRecovery | null;
  /**
   * A write of `scope` failed (or its outcome is unknown): the scope stays locked until `endRecovery`. Call it
   * after `finish` of the failed write. Returns `false` when a write of the scope is still in flight.
   */
  startRecovery(scope: ReorderScope): boolean;
  /** The authoritative read of a recovery failed: the scope stays locked and a Retry of the read is offered. */
  failRecovery(scope: ReorderScope): void;
  /** A Retry of the read of a failed recovery. Returns `false` when the scope is not in a failed recovery. */
  retryRecovery(scope: ReorderScope): boolean;
  /** The authoritative read succeeded: the lock is released. */
  endRecovery(scope: ReorderScope): void;
  /** Remembers the order the User asked for while a write was running (the newest one wins). */
  enqueue(scope: ReorderScope, ids: readonly string[]): void;
  /** The queued order of `scope`, if any. */
  queued(scope: ReorderScope): readonly string[] | null;
  /** Takes the queued order and clears it. */
  takeQueued(scope: ReorderScope): string[] | null;
  /** Drops the queued order (the write failed, or the scope is gone). */
  dropQueued(scope: ReorderScope): void;
  /**
   * Marks the write as stale: the User navigated away from its scope, so its late answer must not be applied.
   * The lock is NOT released -- the request is still running and a second write of the same scope would overlap it.
   */
  markStale(write: ReorderWrite): void;
  /** Marks the write of `scope` as stale (the User left that list), if one is running. */
  markScopeStale(scope: ReorderScope): void;
  /** True while the write may still apply its result (it is the scope's write and its scope has not changed). */
  isCurrent(write: ReorderWrite): boolean;
  /** Releases the lock. `true` when the write was the scope's write. */
  finish(write: ReorderWrite): boolean;
}

export function createReorderCoordinator(): ReorderCoordinator {
  const scopes = new Map<ReorderScope, ScopeState>();
  let counter = 0;

  const stateOf = (scope: ReorderScope): ScopeState => {
    let state = scopes.get(scope);
    if (!state) {
      state = { write: null, stale: false, queued: null, recovery: null };
      scopes.set(scope, state);
    }
    return state;
  };

  return {
    begin(scope) {
      const state = stateOf(scope);
      if (state.write || state.recovery) return null; // the lock: one write per scope at a time, none while recovering
      const write: ReorderWrite = { scope, id: ++counter };
      state.write = write;
      state.stale = false;
      return write;
    },
    isBusy(scope) {
      return scopes.get(scope)?.write !== null && scopes.get(scope) !== undefined;
    },
    isAnyBusy() {
      for (const state of scopes.values()) {
        if (state.write || state.recovery) return true;
      }
      return false;
    },
    isLocked(scope) {
      const state = scopes.get(scope);
      return Boolean(state?.write || state?.recovery);
    },
    recoveryOf(scope) {
      return scopes.get(scope)?.recovery ?? null;
    },
    startRecovery(scope) {
      const state = stateOf(scope);
      if (state.write) return false;
      state.recovery = 'reading';
      return true;
    },
    failRecovery(scope) {
      const state = scopes.get(scope);
      if (state?.recovery) state.recovery = 'failed';
    },
    retryRecovery(scope) {
      const state = scopes.get(scope);
      if (state?.recovery !== 'failed') return false;
      state.recovery = 'reading';
      return true;
    },
    endRecovery(scope) {
      const state = scopes.get(scope);
      if (state) state.recovery = null;
    },
    enqueue(scope, ids) {
      stateOf(scope).queued = [...ids];
    },
    queued(scope) {
      return scopes.get(scope)?.queued ?? null;
    },
    takeQueued(scope) {
      const state = scopes.get(scope);
      if (!state || !state.queued) return null;
      const queued = state.queued;
      state.queued = null;
      return queued;
    },
    dropQueued(scope) {
      const state = scopes.get(scope);
      if (state) state.queued = null;
    },
    markStale(write) {
      const state = scopes.get(write.scope);
      if (state && state.write?.id === write.id) state.stale = true;
    },
    markScopeStale(scope) {
      const state = scopes.get(scope);
      if (state?.write) state.stale = true;
    },
    isCurrent(write) {
      const state = scopes.get(write.scope);
      return state?.write?.id === write.id && !state.stale;
    },
    finish(write) {
      const state = scopes.get(write.scope);
      if (!state || state.write?.id !== write.id) return false;
      state.write = null;
      state.stale = false;
      return true;
    },
  };
}

/** Why a reorder write failed. */
export type ReorderFailure = 'order-mismatch' | 'unauthenticated' | 'failed';

/**
 * Classifies a failed reorder write.
 *
 * - `order-mismatch`: the Backend answered `409 ORDER_MISMATCH` -- the list changed while the write was on its
 *   way. The order the User saw is no longer the Backend's order, so the list has to be reloaded before anything
 *   else can be tried.
 * - `unauthenticated`: the Staff session is gone; the caller sends the User to the login page.
 * - `failed`: anything else, including a network failure, where the write may or may not have been applied.
 */
export function classifyReorderFailure(error: unknown): ReorderFailure {
  if (error instanceof ApiError && error.code === 'ORDER_MISMATCH') return 'order-mismatch';
  if (error instanceof ApiError && (error.status === 401 || error.code === 'UNAUTHENTICATED')) {
    return 'unauthenticated';
  }
  return 'failed';
}

/**
 * Lays an optimistic order over an authoritative list, without touching the list.
 *
 * The authoritative lists (the Categories of a Menu, the Products of a Category, the Restaurant's Product
 * catalogue) are only ever replaced by what the Backend answered. A move the User has made but the Backend has not
 * confirmed lives apart from them, as an order of ids, and is applied here for display only -- so a failed write, or
 * a list the User has left, can never leave a guess behind in the authoritative data.
 *
 * Items named by `order` come first, in that order; anything the order does not name (a row that arrived since)
 * keeps its authoritative position after them; ids the list no longer has are ignored.
 */
export function applyOrder<T extends { id: string }>(items: readonly T[], order: readonly string[] | null | undefined): T[] {
  if (!order || order.length === 0) return [...items];
  const byId = new Map(items.map((item) => [item.id, item] as const));
  const named = new Set<string>();
  const ordered: T[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (item && !named.has(id)) {
      named.add(id);
      ordered.push(item);
    }
  }
  return [...ordered, ...items.filter((item) => !named.has(item.id))];
}
