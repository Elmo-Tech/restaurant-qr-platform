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
  let reading = false;
  let disposed = false;
  let revision = 0;
  let authorizationRevision = 0;
  let mutationDenied = false;
  let mutating = false;
  let queued = false;
  let controller: AbortController | undefined;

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
    reading = true;
    const started = revision;
    const active = new AbortController();
    controller = active;
    options.publish(state, true, mutationDenied);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    let settled = true;
    let finished = false;
    try {
      const bounded = new Promise<never>((_, reject) => {
        onAbort = () => reject(new Error('Setup read aborted'));
        active.signal.addEventListener('abort', onAbort, { once: true });
        timer = setTimeout(() => active.abort(), options.timeoutMs ?? 10_000);
      });
      const work = options.load(active.signal);
      settled = false;
      const settle = () => {
        settled = true;
        if (finished && !disposed) {
          reading = false;
          options.publish(state, false, mutationDenied);
          flushQueued();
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
      finished = true;
      if (settled) reading = false;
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
    dispose() { disposed = true; controller?.abort(); },
  };
}
