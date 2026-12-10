import { getConnection, type ConnectionView } from './api';

type Flight = { controller: AbortController; promise: Promise<ConnectionView>; waiters: number };
const flights = new Map<string, Flight>();
const listeners = new Map<string, Set<(mutationPending: boolean) => void>>();
const mutations = new Map<string, number>();
const resultListeners = new Map<string, Set<(connection: ConnectionView) => void>>();
const failureListeners = new Map<string, Set<(error: unknown) => void>>();

function notify(restaurantId: string): void {
  const pending = (mutations.get(restaurantId) ?? 0) > 0;
  listeners.get(restaurantId)?.forEach(listener => listener(pending));
}

/** A pairing write makes every previous status read uncertain until it settles. */
export function beginDashboardConnectionMutation(restaurantId: string): void {
  mutations.set(restaurantId, (mutations.get(restaurantId) ?? 0) + 1);
  invalidateDashboardConnection(restaurantId);
}

export function endDashboardConnectionMutation(restaurantId: string): void {
  const count = mutations.get(restaurantId) ?? 0;
  if (count <= 1) mutations.delete(restaurantId);
  else mutations.set(restaurantId, count - 1);
  notify(restaurantId);
}

/** Pairing changes invalidate a potentially older status read in every dashboard consumer. */
export function invalidateDashboardConnection(restaurantId: string): void {
  const flight = flights.get(restaurantId);
  if (flight) {
    flights.delete(restaurantId);
    flight.controller.abort();
  }
  notify(restaurantId);
}

export function subscribeDashboardConnection(restaurantId: string, listener: (mutationPending: boolean) => void): () => void {
  let group = listeners.get(restaurantId);
  if (!group) listeners.set(restaurantId, group = new Set());
  group.add(listener);
  if ((mutations.get(restaurantId) ?? 0) > 0) listener(true);
  return () => {
    group.delete(listener);
    if (group.size === 0 && listeners.get(restaurantId) === group) listeners.delete(restaurantId);
  };
}

/**
 * Every consumer on the page (pairing card, unified management screen) reads through the same in-flight request. A result
 * is announced once per completed request, and only while that request is still the current one: a read superseded by a
 * pairing write or an explicit invalidation never reaches a listener. Nothing is cached; a later read asks the Backend again.
 */
export function subscribeDashboardConnectionResults(restaurantId: string, listener: (connection: ConnectionView) => void): () => void {
  let group = resultListeners.get(restaurantId);
  if (!group) resultListeners.set(restaurantId, group = new Set());
  group.add(listener);
  return () => {
    group.delete(listener);
    if (group.size === 0 && resultListeners.get(restaurantId) === group) resultListeners.delete(restaurantId);
  };
}

/**
 * The failing counterpart of `subscribeDashboardConnectionResults`: a read that was refused (403 / 404 / 401) or failed
 * (5xx, network) is announced to every consumer once, only while that request is still the current one. Each consumer
 * classifies the error itself, so no consumer keeps showing an older "connected" answer that this read just contradicted.
 * Aborted reads (superseded, invalidated, or a consumer's own timeout) are not failures of the connection and are never announced.
 */
export function subscribeDashboardConnectionFailures(restaurantId: string, listener: (error: unknown) => void): () => void {
  let group = failureListeners.get(restaurantId);
  if (!group) failureListeners.set(restaurantId, group = new Set());
  group.add(listener);
  return () => {
    group.delete(listener);
    if (group.size === 0 && failureListeners.get(restaurantId) === group) failureListeners.delete(restaurantId);
  };
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

/** Share only an in-flight read, never a cached connection result or pairing response. */
export function getDashboardConnection(restaurantId: string, signal: AbortSignal): Promise<ConnectionView> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if ((mutations.get(restaurantId) ?? 0) > 0) {
    return new Promise((resolve, reject) => {
      const abort = () => { unsubscribe(); reject(new DOMException('Aborted', 'AbortError')); };
      const unsubscribe = subscribeDashboardConnection(restaurantId, pending => {
        if (pending) return;
        unsubscribe();
        signal.removeEventListener('abort', abort);
        getDashboardConnection(restaurantId, signal).then(resolve, reject);
      });
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  let flight = flights.get(restaurantId);
  if (!flight) {
    const controller = new AbortController();
    const promise = getConnection(restaurantId, { signal: controller.signal });
    flight = { controller, promise, waiters: 0 };
    flights.set(restaurantId, flight);
    const current = flight;
    void promise.then(value => {
      if (flights.get(restaurantId) !== current) return;
      flights.delete(restaurantId);
      resultListeners.get(restaurantId)?.forEach(listener => { try { listener(value); } catch { /* one consumer must not break the others */ } });
    }, error => {
      if (flights.get(restaurantId) !== current) return;
      flights.delete(restaurantId);
      if (isAbortError(error)) return;
      failureListeners.get(restaurantId)?.forEach(listener => { try { listener(error); } catch { /* one consumer must not break the others */ } });
    });
  }
  const current = flight;
  current.waiters++;
  return new Promise((resolve, reject) => {
    let finished = false;
    const release = () => {
      if (finished) return false;
      finished = true;
      signal.removeEventListener('abort', abort);
      current.waiters--;
      if (current.waiters === 0 && flights.get(restaurantId) === current) {
        flights.delete(restaurantId);
        current.controller.abort();
      }
      return true;
    };
    const abort = () => { if (release()) reject(new DOMException('Aborted', 'AbortError')); };
    signal.addEventListener('abort', abort, { once: true });
    current.promise.then(value => { if (release()) resolve(value); }, error => { if (release()) reject(error); });
  });
}
