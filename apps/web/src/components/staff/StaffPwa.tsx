'use client';

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useStaffI18n } from '../../lib/i18n/client';
import { Button } from '../ui/Button';
import { unregisterPwaWorker } from '../../lib/pwa/unregister-client';
import { InstallInvitation } from '../pwa/InstallInvitation';

type InstallEvent = Event & {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

function subscribeOnline(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}
function subscribeDisplay(notify: () => void) {
  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
function displaySnapshot() {
  if (!window.isSecureContext || window.top !== window.self) return 'unavailable';
  const ios = navigator as Navigator & { standalone?: boolean };
  if (ios.standalone || window.matchMedia('(display-mode: standalone)').matches) return 'standalone';
  return 'browser';
}

const PwaContext = createContext<{
  enabled: boolean;
  canInstall: boolean;
  prompt: InstallEvent | null;
  install: () => Promise<void>;
  busy: boolean;
  online: boolean;
} | null>(null);

export function useStaffPwaEnabled() { return useContext(PwaContext)?.enabled === true; }

export function StaffPwaProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { t } = useStaffI18n();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const display = useSyncExternalStore(subscribeDisplay, displaySnapshot, () => 'unavailable');
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    if (!enabled) {
      void unregisterPwaWorker('/staff-pwa-sw.js', '/staff');
      return;
    }
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // Leave the shared Next dev/browser harness untouched. Real worker
    // acceptance must use a production build on HTTPS or localhost.
    if (process.env.NODE_ENV === 'production' && window.isSecureContext && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register('/staff-pwa-sw.js', { scope: '/staff', updateViaCache: 'none' }).catch(() => {
        // Installation support must never block an authenticated Staff page.
      });
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [enabled]);

  async function install() {
    if (!enabled || !prompt || lock.current || !online) return;
    lock.current = true;
    setBusy(true);
    const current = prompt;
    try {
      await current.prompt();
      await current.userChoice;
      // Acceptance of the browser dialog alone does not prove installation.
    } catch {
      // The browser may invalidate the one-shot prompt. Manual help remains.
    } finally {
      setPrompt(previous => previous === current ? null : previous);
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <PwaContext.Provider value={{ enabled, canInstall: enabled && display === 'browser' && !installed, prompt, install, busy, online }}>
      {enabled ? <span hidden data-staff-pwa-enabled="true" /> : null}
      {enabled && !online ? (
        <div role="status" data-testid="staff-offline-notice" className="border-b border-border bg-warning-soft px-4 py-3 text-sm font-medium text-foreground">
          {t('pwa.offline')}
        </div>
      ) : null}
      <StaffPwaInvitation />
      {children}
    </PwaContext.Provider>
  );
}

function StaffPwaInvitation() {
  const { t } = useStaffI18n();
  const pwa = useContext(PwaContext);
  if (!pwa?.canInstall) return null;
  return <InstallInvitation storageKey="wayta-staff-install-dismissed-v1"
    title={t('pwa.title')} description={t('pwa.description')} installLabel={t('pwa.install')}
    later={t('pwa.later')} helpTitle={t('pwa.instructions')} ios={t('pwa.ios')} other={t('pwa.other')}
    busy={pwa.busy} onInstall={pwa.prompt && pwa.online ? () => void pwa.install() : undefined} />;
}

export function StaffPwaInstall() {
  const { t } = useStaffI18n();
  const pwa = useContext(PwaContext);
  const [help, setHelp] = useState(false);
  if (!pwa?.canInstall) return null;

  return (
    <section aria-label={t('pwa.title')} className="rounded-xl border border-border bg-card p-4" data-testid="staff-pwa-install">
      <h2 className="font-semibold text-foreground">{t('pwa.title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('pwa.description')}</p>
      <Button type="button" variant="secondary" className="mt-3 min-h-11" disabled={pwa.busy} onClick={() => { if (pwa.prompt && pwa.online) void pwa.install(); else setHelp(true); }}>
        {t('pwa.install')}
      </Button>
      <details open={help || undefined} className="mt-2 text-sm text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-foreground">{t('pwa.instructions')}</summary>
        <p>{t('pwa.ios')}</p>
        <p className="mt-2">{t('pwa.other')}</p>
      </details>
    </section>
  );
}
