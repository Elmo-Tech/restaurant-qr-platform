'use client';

import { useState, useSyncExternalStore } from 'react';

const subscribe = () => () => {};
type Props = {
  storageKey: string; title: string; description: string; installLabel: string; later: string;
  helpTitle: string; ios: string; other: string; guest?: boolean; busy?: boolean;
  onInstall?: () => void; href?: string;
};

/** Non-modal floating bottom card. Session-only dismissal; the existing
 * permanent install entry remains. Native prompt must be called in the tap. */
export function InstallInvitation({ storageKey, title, description, installLabel, later, helpTitle, ios, other, guest, busy, onInstall, href }: Props) {
  const [dismissed, setDismissed] = useState(false);
  const [help, setHelp] = useState(false);
  const stored = useSyncExternalStore(subscribe, () => {
    try { return sessionStorage.getItem(storageKey) === '1'; } catch { return false; }
  }, () => false);
  if (dismissed || stored) return null;
  const surface = guest ? 'border-g-line bg-g-surface text-g-text' : 'border-border bg-card text-foreground';
  const muted = guest ? 'text-g-text-2' : 'text-muted-foreground';
  const action = 'inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 ';
  const primary = action + (guest ? 'bg-g-accent text-g-on-accent' : 'bg-primary text-primary-foreground');
  function dismiss() {
    setDismissed(true);
    try { sessionStorage.setItem(storageKey, '1'); } catch { /* optional UI preference */ }
  }
  return (
    <section aria-label={title} data-testid={guest ? 'guest-pwa-invitation' : 'staff-pwa-invitation'}
      className={'fixed inset-x-3 mx-auto max-h-[min(50dvh,24rem)] w-auto max-w-sm overflow-y-auto overscroll-contain rounded-2xl border p-3 shadow-xl print:hidden sm:inset-x-auto sm:end-5 sm:w-96 ' +
        (guest ? 'z-50 bottom-[calc(0.875rem+env(safe-area-inset-bottom,0px))] ' : 'z-30 bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:bottom-5 ') + surface}>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className={'flex size-10 shrink-0 items-center justify-center rounded-xl ' + (guest ? 'bg-g-accent text-g-on-accent' : 'bg-primary text-primary-foreground')}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="6" y="2" width="12" height="20" rx="3" /><path d="M9 16h6M12 6v6m-2.5-2.5 2.5 2.5 2.5-2.5" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-snug">{title}</p>
            <p className={'mt-1 text-xs leading-relaxed ' + muted}>{description}</p>
          </div>
          <button type="button" aria-label={later} title={later} onClick={dismiss}
            className={'-me-1 -mt-1 flex size-11 shrink-0 items-center justify-center rounded-xl focus-visible:outline-2 ' + muted}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          {href ? <a className={primary + ' w-full'} href={href} target="_blank" rel="noopener noreferrer">{installLabel}</a> :
            <button type="button" className={primary + ' w-full'} disabled={busy} onClick={() => { if (onInstall) onInstall(); else setHelp(true); }}>{installLabel}</button>}
        </div>
        {help ? <div role="status" className={'rounded-xl border p-3 text-xs leading-relaxed ' + surface}>
          <p className="font-bold">{helpTitle}</p>
          <p className="mt-1">{ios}</p>
          <p className="mt-1">{other}</p>
        </div> : null}
      </div>
    </section>
  );
}
