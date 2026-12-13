'use client';

import { useEffect } from 'react';
import { useStaffPwaEnabled } from '../../components/staff/StaffPwa';

type BadgeNavigator = Navigator & {
  setAppBadge?: () => Promise<void>;
  clearAppBadge?: () => Promise<void>;
  standalone?: boolean;
};

// Serialize calls within this window, so a slow set cannot overtake a clear.
// No count or identifier is persisted. The dot is deliberately non-numeric:
// multiple windows, tenants and branch filters are not a global unread count.
let tail: Promise<unknown> = Promise.resolve();
function updateBadge(show: boolean) {
  const nav = navigator as BadgeNavigator;
  if (typeof nav.setAppBadge !== 'function' || typeof nav.clearAppBadge !== 'function') return;
  tail = tail.then(() => show ? nav.setAppBadge?.() : nav.clearAppBadge?.()).catch(() => undefined);
}

/** Optional, foreground-only indication of current authorized work. Never a
 * substitute for the board, and never an indication of unseen push messages. */
export function useStaffAttentionBadge(hasAttention: boolean, lastSuccess: number | null, maxAgeMs: number) {
  const enabled = useStaffPwaEnabled();
  useEffect(() => {
    if (!enabled) return;
    const display = window.matchMedia('(display-mode: standalone)');
    const nav = navigator as BadgeNavigator;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => updateBadge(false);
    const sync = () => {
      if (disposed) return;
      if (timer !== undefined) clearTimeout(timer);
      const remaining = lastSuccess === null ? 0 : maxAgeMs - (Date.now() - lastSuccess);
      const show = (display.matches || nav.standalone === true) &&
        document.visibilityState === 'visible' && document.hasFocus() &&
        nav.onLine && hasAttention && remaining > 0;
      updateBadge(show);
      if (show) timer = setTimeout(sync, remaining);
    };
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('blur', clear);
    window.addEventListener('pagehide', clear);
    document.addEventListener('visibilitychange', sync);
    display.addEventListener('change', sync);
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('blur', clear);
      window.removeEventListener('pagehide', clear);
      document.removeEventListener('visibilitychange', sync);
      display.removeEventListener('change', sync);
      clear();
    };
  }, [enabled, hasAttention, lastSuccess, maxAgeMs]);
}
