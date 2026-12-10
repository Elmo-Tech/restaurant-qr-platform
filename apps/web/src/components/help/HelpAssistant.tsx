'use client';

import dynamic from 'next/dynamic';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Button } from '../ui/Button';
import { WaytaClocheTile } from '../brand/WaytaClocheTile';
import { useStaffI18n } from '../../lib/i18n/client';
import { hasStickyMobileActions } from '../../lib/help/page-context';
import type { HelpAccess } from '../../lib/help/types';
import type { ChatMessage } from './conversation';

/**
 * F2 -- the Staff help assistant's shell: the floating launcher, the header entry for phones, and the open /
 * conversation state. The chat itself (`HelpPanel`) and the FAQ content are loaded only when it is first opened,
 * so no other Staff page pays for them. Read-only: it explains and links to existing pages, nothing else.
 */

interface HelpAssistantContextValue {
  isOpen: boolean;
  open: () => void;
}

const HelpAssistantContext = createContext<HelpAssistantContextValue | null>(null);

// `ssr: false`: the panel only ever exists after a click, in the browser.
const HelpPanel = dynamic(() => import('./HelpPanel').then((module) => module.HelpPanel), { ssr: false });

export function HelpAssistantProvider({
  restaurantId,
  access,
  children,
}: {
  restaurantId: string;
  access: HelpAccess;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  // The conversation outlives closing the panel and moving between pages; a reload starts a new one.
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const openerRef = useRef<HTMLElement | null>(null);
  const panelId = useId();
  /** Where focus goes when the panel closes. `null` after a navigation: the new page owns focus then. */
  const restoreFocusRef = useRef(true);

  const open = useCallback(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    restoreFocusRef.current = true;
    setIsOpen(true);
  }, []);

  const close = useCallback((options?: { restoreFocus?: boolean }) => {
    restoreFocusRef.current = options?.restoreFocus ?? true;
    setIsOpen(false);
  }, []);

  // Back / Forward or any other route change closes the panel; the page that was reached takes the focus.
  const lastPathRef = useRef(pathname);
  useEffect(() => {
    if (lastPathRef.current === pathname) return;
    lastPathRef.current = pathname;
    close({ restoreFocus: false });
  }, [pathname, close]);

  // Return focus to whatever opened the panel (launcher or header entry) once it has closed.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (wasOpenRef.current && !isOpen && restoreFocusRef.current) openerRef.current?.focus();
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  const value = useMemo(() => ({ isOpen, open }), [isOpen, open]);
  const base = `/staff/restaurants/${restaurantId}`;

  return (
    <HelpAssistantContext.Provider value={value}>
      {children}
      <HelpLauncher panelId={panelId} hiddenOnPhone={hasStickyMobileActions(pathname, base)} />
      {isOpen ? (
        <HelpPanel
          panelId={panelId}
          restaurantId={restaurantId}
          access={access}
          pathname={pathname}
          messages={messages}
          setMessages={setMessages}
          onClose={close}
        />
      ) : null}
    </HelpAssistantContext.Provider>
  );
}

export function useHelpAssistant(): HelpAssistantContextValue {
  const value = useContext(HelpAssistantContext);
  if (!value) throw new Error('useHelpAssistant must be used inside <HelpAssistantProvider>.');
  return value;
}

/** Same "on-screen keyboard is up" test the bottom navigation and the Guest-menu button use. */
function useKeyboardUp(): boolean {
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const check = () => {
      const editing =
        document.activeElement instanceof HTMLElement &&
        document.activeElement.matches('input, textarea, select, [contenteditable="true"]');
      setKeyboardUp(editing && window.innerHeight - viewport.height - viewport.offsetTop > 150);
    };
    viewport.addEventListener('resize', check);
    viewport.addEventListener('scroll', check);
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    return () => {
      viewport.removeEventListener('resize', check);
      viewport.removeEventListener('scroll', check);
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, []);
  return keyboardUp;
}

/**
 * The floating launcher: a 48 px round button at the inline-end corner, stacked ABOVE the Guest-menu button's slot
 * so the two never overlap (that button sits at the same corner on most pages). On a phone, pages that carry their
 * own sticky action bar get the same entry in the page header instead (`HelpHeaderEntry`).
 */
function HelpLauncher({ panelId, hiddenOnPhone }: { panelId: string; hiddenOnPhone: boolean }) {
  const { t } = useStaffI18n();
  const { isOpen, open } = useHelpAssistant();
  const keyboardUp = useKeyboardUp();
  return (
    <div
      className={`fixed end-4 bottom-[calc(9.25rem+env(safe-area-inset-bottom))] z-40 lg:end-6 lg:bottom-[5.5rem] print:hidden ${
        keyboardUp ? 'hidden' : ''
      } ${hiddenOnPhone ? 'max-lg:hidden' : ''}`}
    >
      <button
        type="button"
        data-help-launcher
        onClick={open}
        aria-label={t('help.launcher')}
        title={t('help.launcher')}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        className="group flex size-12 items-center justify-center overflow-hidden rounded-full border border-border bg-card text-primary shadow-lg outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <WaytaClocheTile className="size-full transition-[filter] group-hover:brightness-95" markSize={20} />
      </button>
    </div>
  );
}

/** The page-header entry (phones only), shown where the floating launcher steps aside. */
export function HelpHeaderEntry() {
  const { t } = useStaffI18n();
  const { isOpen, open } = useHelpAssistant();
  return (
    <Button
      type="button"
      variant="secondary"
      data-help-header-entry
      onClick={open}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      className="min-h-11 shrink-0 px-3 lg:hidden print:hidden"
    >
      <WaytaClocheTile className="size-6" markSize={10} />
      {t('help.headerEntry')}
    </Button>
  );
}
