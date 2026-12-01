export type ReadState<T> = {
  value: T | null;
  lastSuccess: number | null;
  status: 'loading' | 'success' | 'failure';
  observedAt: number;
};

export function initialRead<T>(): ReadState<T> {
  return { value: null, lastSuccess: null, status: 'loading', observedAt: 0 };
}

export function beginRead<T>(state: ReadState<T>, now: number): ReadState<T> {
  return { ...state, status: 'loading', observedAt: now };
}

export function finishRead<T>(value: T, now: number): ReadState<T> {
  return { value, lastSuccess: now, status: 'success', observedAt: now };
}

export function failRead<T>(state: ReadState<T>, now: number, denied: boolean): ReadState<T> {
  return { value: denied ? null : state.value, lastSuccess: denied ? null : state.lastSuccess, status: 'failure', observedAt: now };
}

export function sameUtcDay(a: number, b: number): boolean {
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
}
