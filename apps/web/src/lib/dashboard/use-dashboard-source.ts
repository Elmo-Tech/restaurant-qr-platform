'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isUnauthenticatedError, redirectToLogin } from '../menu/error-message';
import { createSourceReader, type SourceState } from './source-state';

const POLL_MS = 30_000;

/** One independently authorized, scope-bound source; no old scope can render on the next render. */
export function useDashboardSource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  isEmpty: (data: T) => boolean,
) {
  const token = useMemo(() => ({ key }), [key]);
  const [snapshot, setSnapshot] = useState<{ token: object; state: SourceState<T>; busy: boolean } | null>(null);
  const reader = useRef<{ token: object; refresh: () => Promise<void> } | null>(null);

  useEffect(() => {
    if (key === null) return;
    const current = createSourceReader({
      load,
      isEmpty,
      publish: (state, busy) => setSnapshot({ token, state, busy }),
      onUnauthenticated: (error) => {
        if (!isUnauthenticatedError(error)) return false;
        redirectToLogin();
        return true;
      },
    });
    reader.current = { token, refresh: current.refresh };
    // Avoid updating React state synchronously in the effect.
    queueMicrotask(() => void current.refresh());
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void current.refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void current.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      current.dispose();
      if (reader.current?.refresh === current.refresh) reader.current = null;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key, token, load, isEmpty]);

  const refresh = useCallback(() => {
    if (reader.current?.token === token) void reader.current.refresh();
  }, [token]);
  const current = key !== null && snapshot?.token === token ? snapshot : null;
  return { state: current?.state ?? ({ status: 'loading' } as SourceState<T>), busy: current?.busy ?? false, refresh };
}
