export type SetupSourceState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T; lastSuccess: number }
  | { status: 'stale'; data: T; lastSuccess: number; error: unknown }
  | { status: 'failure'; error: unknown };

/** A reader belongs to one restaurant and cannot publish after disposal. */
export function createSetupSource<T>(options: {
  load: (signal: AbortSignal) => Promise<T>;
  publish: (state: SetupSourceState<T>, reading: boolean, mutationDenied: boolean) => void;
  isDenied: (error: unknown) => boolean;
  onError: (error: unknown) => void;
  timeoutMs?: number;
}) {
  let state: SetupSourceState<T> = { status: 'loading' };
  // `reading` is what the member sees (Retry disabled, "refreshing"); `inFlight` is the physical lock. They differ
  // only after a timeout: a transport that ignores abort keeps the lock (no overlapping read) but must not keep
  // the visible refreshing state forever.
  let reading = false;
  let inFlight = false;
  let disposed = false;
  let revision = 0;
  let authorizationRevision = 0;
  let mutationDenied = false;
  let mutating = false;
  // A refresh requested during a mutation: runs once after it (the mutation barrier).
  let queued = false;
  // A Retry waiting behind a timed-out, still unsettled transport (bounded by `queueTimer`).
  let waiting = false;
  let controller: AbortController | undefined;
  let queueTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = () => options.timeoutMs ?? 10_000;

  function clearQueueTimer() {
    if (queueTimer !== undefined) clearTimeout(queueTimer);
    queueTimer = undefined;
  }

  function flushQueued() {
    if (!disposed && !mutating && !reading && queued) {
      queued = false;
      queueMicrotask(() => void refresh());
    }
  }

  async function refresh() {
    if (disposed) return;
    if (mutating) { queued = true; return; }
    if (reading) return;
    if (inFlight) {
      // A timed-out transport has not settled: queue ONE retry behind it, bounded by one deadline. On expiry the
      // retry is dropped and the explicit failure / stale state is published again with `reading = false`.
      waiting = true;
      reading = true;
      clearQueueTimer();
      queueTimer = setTimeout(() => {
        queueTimer = undefined;
        if (disposed || !waiting) return;
        waiting = false;
        reading = false;
        options.publish(state, false, mutationDenied);
        flushQueued();
      }, deadline());
      options.publish(state, true, mutationDenied);
      return;
    }
    reading = true;
    inFlight = true;
    const started = revision;
    const active = new AbortController();
    controller = active;
    options.publish(state, true, mutationDenied);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      const bounded = new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error('Setup read aborted'));
        active.signal.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => active.abort(), deadline());
      });
      let work: Promise<T>;
      try {
        work = options.load(active.signal);
      } catch (error) {
        inFlight = false;
        throw error;
      }
      const settle = () => {
        inFlight = false;
        // A retry that queued behind this transport while it was stuck now runs, unless a mutation owns the barrier.
        if (waiting && !disposed) {
          clearQueueTimer();
          waiting = false;
          reading = false;
          if (mutating) queued = true;
          else queueMicrotask(() => void refresh());
        }
      };
      void work.then(settle, settle);
      const data = await Promise.race([work, bounded]);
      if (!disposed && started === revision) state = { status: 'success', data, lastSuccess: Date.now() };
    } catch (error) {
      if (!disposed && (started === revision || options.isDenied(error))) {
        const denied = options.isDenied(error);
        if (denied) { authorizationRevision++; revision++; mutationDenied = true; }
        state = !denied && 'data' in state
          ? { status: 'stale', data: state.data, lastSuccess: state.lastSuccess, error }
          : { status: 'failure', error };
        options.onError(error);
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort) active.signal.removeEventListener('abort', onAbort);
      // This attempt's visible state ends here (result, error or deadline) even if its transport has not settled.
      reading = false;
      if (!disposed) options.publish(state, reading, mutationDenied);
      flushQueued();
    }
  }

  return {
    refresh,
    // A GET started before a mutation must not overwrite its confirmed result.
    beginMutation() {
      if (disposed || mutating || mutationDenied) return null;
      mutating = true;
      revision++;
      return authorizationRevision;
    },
    confirm(data: T, authorization: number) {
      if (disposed) return false;
      mutating = false;
      const accepted = authorization === authorizationRevision;
      if (accepted) {
        revision++;
        state = { status: 'success', data, lastSuccess: Date.now() };
        options.publish(state, reading, mutationDenied);
      }
      flushQueued();
      return accepted;
    },
    failMutation(error: unknown, authorization: number) {
      if (disposed) return false;
      mutating = false;
      const denied = options.isDenied(error);
      const accepted = denied || authorization === authorizationRevision;
      if (accepted) {
        revision++;
        if (denied) { authorizationRevision++; mutationDenied = true; }
        state = !denied && 'data' in state
          ? { status: 'stale', data: state.data, lastSuccess: state.lastSuccess, error }
          : { status: 'failure', error };
        options.publish(state, reading, mutationDenied);
      }
      flushQueued();
      return accepted;
    },
    isActive() { return !disposed; },
    dispose() { disposed = true; clearQueueTimer(); controller?.abort(); },
  };
}
