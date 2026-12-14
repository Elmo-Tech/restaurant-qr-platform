'use client';

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { GUEST_WORKER, type guestPwaMode } from '../../../lib/public-menu/guest-pwa';
import { unregisterPwaWorker } from '../../../lib/pwa/unregister-client';
import { InstallInvitation } from '../../../components/pwa/InstallInvitation';

type Mode = ReturnType<typeof guestPwaMode>;
type InstallPrompt = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: string }> };

const GuestPwa = createContext<{
  mode: Mode; available: boolean; prompt: InstallPrompt | null; busy: boolean; install: () => Promise<void>;
} | null>(null);

function subscribe(notify: () => void) {
  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}
function canInstall() {
  return window.isSecureContext && window.top === window.self &&
    !window.matchMedia('(display-mode: standalone)').matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone;
}

export function GuestPwaProvider({ mode, children }: { mode: Mode; children: ReactNode }) {
  const available = useSyncExternalStore(subscribe, canInstall, () => false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const enabled = mode?.kind === 'install';
  useEffect(() => {
    if (!window.isSecureContext || window.top !== window.self) return;
    if (!enabled) { void unregisterPwaWorker(GUEST_WORKER, '/'); return; }
    const onPrompt = (event: Event) => { event.preventDefault(); setPrompt(event as InstallPrompt); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (process.env.NODE_ENV === 'production' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register(GUEST_WORKER, { scope: '/', updateViaCache: 'none' }).catch(() => undefined);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [enabled]);

  async function install() {
    if (!enabled || !prompt || lock.current) return;
    lock.current = true;
    setBusy(true);
    const current = prompt;
    try { await current.prompt(); await current.userChoice; }
    catch { /* Manual instructions remain. */ }
    finally {
      setPrompt(previous => previous === current ? null : previous);
      setBusy(false);
      lock.current = false;
    }
  }
  return <GuestPwa.Provider value={{ mode, available: available && !installed, prompt, busy, install }}>{children}</GuestPwa.Provider>;
}

/** Every published skin gets an entry invitation, not a blocking modal. */
export function GuestPwaInvitation({ locale }: { locale: string }) {
  const pwa = useContext(GuestPwa);
  if (!pwa?.mode || !pwa.available) return null;
  const ar = locale === 'ar';
  const label = ar ? 'تثبيت تطبيق المطعم' : 'Install restaurant app';
  return <InstallInvitation guest storageKey="wayta-guest-install-dismissed-v1"
    title={label} installLabel={label}
    description={ar ? 'اطلب مرة تانية بسهولة من الشاشة الرئيسية.' : 'Order again easily from your home screen.'}
    later={ar ? 'ليس الآن' : 'Not now'} helpTitle={ar ? 'طريقة التثبيت' : 'How to install'}
    ios={ar ? 'آيفون: افتح في سفاري ← مشاركة ← إضافة إلى الشاشة الرئيسية.' : 'iPhone: open in Safari, Share, Add to Home Screen.'}
    other={ar ? 'أندرويد والكمبيوتر: من قائمة المتصفح اختر تثبيت التطبيق أو إضافة إلى الشاشة الرئيسية إن كان مدعومًا. لو فتحت المنيو داخل واتساب أو إنستجرام، افتحه في المتصفح أولًا.' : 'Android or desktop: choose Install app or Add to Home screen from the browser menu if supported. If opened inside WhatsApp or Instagram, open in your browser first.'}
    href={pwa.mode.kind === 'link' ? pwa.mode.href : undefined}
    busy={pwa.busy} onInstall={pwa.prompt ? () => void pwa.install() : undefined} />;
}

/** Persistent opt-in in the footer and after ordering. */
export function GuestPwaInstall({ locale, afterOrder = false }: { locale: string; afterOrder?: boolean }) {
  const pwa = useContext(GuestPwa);
  const [help, setHelp] = useState(false);
  if (!pwa?.mode || !pwa.available) return null;
  const ar = locale === 'ar';
  const label = ar ? 'أضف تطبيق المطعم' : 'Install restaurant app';
  const style = 'inline-flex min-h-11 items-center justify-center rounded-xl border border-g-line px-3 text-sm font-semibold text-g-text focus-visible:outline-2 focus-visible:outline-offset-2';
  if (pwa.mode.kind === 'link') {
    if (!afterOrder) return null;
    return <a className={style} href={pwa.mode.href} target="_blank" rel="noopener noreferrer">{ar ? 'افتح منيو المطعم لتثبيت التطبيق' : 'Open restaurant menu to install'}</a>;
  }
  return (
    <details className="my-2 max-w-full rounded-xl border border-g-line bg-g-surface px-3 text-sm text-g-text" data-testid="guest-pwa-install">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{label}</summary>
      <div className="pb-3">
        <p className="mb-2">{ar ? 'اطلب مرة أخرى بسهولة من الشاشة الرئيسية. التثبيت اختياري والطلب يحتاج اتصالًا بالإنترنت.' : 'Order again from your home screen. Installation is optional and ordering requires internet.'}</p>
        <button type="button" className={style} disabled={pwa.busy} onClick={() => { if (pwa.prompt) void pwa.install(); else setHelp(true); }}>{label}</button>
        {help ? <p role="status" className="mt-2 font-semibold">{ar ? 'اتبع الخطوات التالية في متصفحك.' : 'Follow the steps below in your browser.'}</p> : null}
        <p className="mt-2">{ar ? 'آيفون: افتح في سفاري ← مشاركة ← إضافة إلى الشاشة الرئيسية. أندرويد والكمبيوتر: اختر تثبيت التطبيق من قائمة المتصفح إذا كان مدعومًا.' : 'iPhone: open in Safari, Share, Add to Home Screen. Android or desktop: choose Install app in the browser menu when supported.'}</p>
      </div>
    </details>
  );
}
