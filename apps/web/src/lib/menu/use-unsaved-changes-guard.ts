'use client';

import { useEffect, useRef } from 'react';
import { anchorLeavesPage, isPlainPrimaryClick } from './unsaved-navigation';

/**
 * Phase 6A-1: protects unsaved work on a page while `active` is true.
 *
 * - Browser unload (reload, close tab, typing another address): the native "Leave site?" prompt.
 * - In-app link navigation (the editor's Back link, the Staff sidebar and breadcrumbs, any `<a>`): one confirm
 *   before the link is followed. Declining cancels the click before Next.js sees it.
 *
 * Deliberately NOT covered: browser Back / Forward within the app (the App Router has no supported way to veto a
 * history traversal; a history-trap would add phantom entries) and programmatic `router.push` calls. Callers that
 * navigate programmatically after a successful write need no guard: nothing is unsaved by then.
 */
export function useUnsavedChangesGuard(active: boolean, message: string): void {
  const messageRef = useRef(message);
  useEffect(() => {
    messageRef.current = message;
  }, [message]);

  useEffect(() => {
    if (!active) return undefined;

    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      // Legacy browsers read `returnValue`; the text itself is never shown by current browsers.
      event.returnValue = '';
    }

    function onClick(event: MouseEvent) {
      if (!isPlainPrimaryClick(event)) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (!anchorLeavesPage(anchor, window.location.href)) return;
      if (!window.confirm(messageRef.current)) {
        event.preventDefault();
        // Capture phase on `document`: stopping here keeps the click from ever reaching Next's <Link> handler.
        event.stopPropagation();
      }
    }

    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [active]);
}
