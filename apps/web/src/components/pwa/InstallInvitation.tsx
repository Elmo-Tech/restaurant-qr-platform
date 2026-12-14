'use client';

import { useState, useSyncExternalStore } from 'react';

const subscribe = () => () => {};
type Props = {
  storageKey: string; title: string; description: string; installLabel: string; later: string;
  helpTitle: string; ios: string; other: string; guest?: boolean; busy?: boolean;
  onInstall?: () => void; href?: string;
};

/** Non-modal, visible entry invitation. Session-only dismissal; the existing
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
  const secondary = action + (guest ? 'border border-g-line' : 'border border-border');
  function dismiss() {
    setDismissed(true);
    try { sessionStorage.setItem(storageKey, '1'); } catch { /* optional UI preference */ }
  }
  return (
    <section aria-label={title} data-testid={guest ? 'guest-pwa-invitation' : 'staff-pwa-invitation'} className={'border-b px-4 py-3 ' + surface}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-bold">{title}</p>
          <p className={'text-sm ' + muted}>{description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {href ? <a className={primary} href={href} target="_blank" rel="noopener noreferrer">{installLabel}</a> :
            <button type="button" className={primary} disabled={busy} onClick={() => { if (onInstall) onInstall(); else setHelp(true); }}>{installLabel}</button>}
          <button type="button" className={secondary} onClick={dismiss}>{later}</button>
        </div>
        {help ? <div role="status" className={'basis-full rounded-xl border p-3 text-sm ' + surface}>
          <p className="font-bold">{helpTitle}</p>
          <p className="mt-1">{ios}</p>
          <p className="mt-1">{other}</p>
        </div> : null}
      </div>
    </section>
  );
}
