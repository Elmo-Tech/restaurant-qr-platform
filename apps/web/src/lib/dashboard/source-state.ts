import { ApiError } from '../api/errors.ts';

/** A successful read is the only event that advances lastSuccess. */
export type SourceState<T> =
  | { status: 'loading' }
  | { status: 'success' | 'empty'; data: T; lastSuccess: number }
  | { status: 'failure'; error: unknown }
  | { status: 'stale'; data: T; lastSuccess: number; error: unknown };

export const DASHBOARD_READ_TIMEOUT_MS = 10_000;

/** A past empty result is not evidence of emptiness during or after a failed refresh. */
export function isUncertain<T>(state: SourceState<T>, busy: boolean): boolean {
  return busy || state.status === 'stale';
}

/** One scope-specific reader. Disposing it prevents even uncooperative late reads from publishing. */
export function createSourceReader<T>(options: {
  load: (signal: AbortSignal) => Promise<T>;
  isEmpty: (data: T) => boolean;
  publish: (state: SourceState<T>, busy: boolean) => void;
  onUnauthenticated: (error: unknown) => boolean;
  timeoutMs?: number;
}) {
  let state: SourceState<T> = { status: 'loading' };
  let busy = false;
  let inFlight = false;
  let queued = false;
  let disposed = false;
  let controller: AbortController | undefined;
  let queueTimer: ReturnType<typeof setTimeout> | undefined;

  function clearQueueTimer() {
    if (queueTimer !== undefined) clearTimeout(queueTimer);
    queueTimer = undefined;
  }

  async function refresh() {
    if (disposed || busy) return;
    if (inFlight) {
      // A timed-out transport may ignore abort. Queue one retry, never a second read.
      // The wait is bounded: if the old transport never settles, the retry is dropped and the
      // explicit failure / stale state is published again instead of refreshing forever.
      queued = true;
      busy = true;
      clearQueueTimer();
      queueTimer = setTimeout(() => {
        queueTimer = undefined;
        if (disposed || !queued) return;
        queued = false;
        busy = false;
        options.publish(state, false);
      }, options.timeoutMs ?? DASHBOARD_READ_TIMEOUT_MS);
      options.publish(state, true);
      return;
    }
    busy = true;
    inFlight = true;
    controller = new AbortController();
    const active = controller;
    options.publish(state, true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          active.abort();
          reject(new Error('Dashboard read timed out'));
        }, options.timeoutMs ?? DASHBOARD_READ_TIMEOUT_MS);
      });
      let read: Promise<T>;
      try {
        read = options.load(active.signal);
      } catch (error) {
        inFlight = false;
        throw error;
      }
      const settled = () => {
        inFlight = false;
        if (queued && !disposed) {
          clearQueueTimer();
          queued = false;
          busy = false;
          queueMicrotask(() => void refresh());
        }
      };
      void read.then(settled, settled);
      const data = await Promise.race([read, timeout]);
      if (disposed) return;
      state = { status: options.isEmpty(data) ? 'empty' : 'success', data, lastSuccess: Date.now() };
    } catch (error) {
      if (disposed) return;
      const denied = error instanceof ApiError && ([401, 403, 404].includes(error.status) || error.code === 'UNAUTHENTICATED');
      state = !denied && 'data' in state
        ? { status: 'stale', data: state.data, lastSuccess: state.lastSuccess, error }
        : { status: 'failure', error };
      options.onUnauthenticated(error);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      busy = false;
      if (!disposed) options.publish(state, false);
    }
  }

  return {
    refresh,
    dispose() {
      disposed = true;
      clearQueueTimer();
      controller?.abort();
    },
  };
}
