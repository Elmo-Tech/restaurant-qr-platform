'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import type { Product } from '../../../../../../lib/menu/types';
import {
  NAVIGATOR_ALL_CATEGORIES,
  categoryProductCounts,
  filterNavigator,
  hasActiveNavigatorFilters,
  navigatorSiblings,
  type NavigatorCatalogue,
} from '../../../../../../lib/menu/product-navigator';
import { isPlainPrimaryClick } from '../../../../../../lib/menu/unsaved-navigation';
import { IconClose, IconSearch } from '../../../../../../components/staff/icons';
import { Input } from '../../../../../../components/ui/Input';
import { Select } from '../../../../../../components/ui/Select';

/**
 * Phase 6A-10 PR 2 (DEC-079): the optional Product Navigator of the Product editor.
 *
 * - Desktop only (>= 1024 px, the width from which the Staff sidebar is shown). Below it NOTHING is rendered: the mobile
 *   focused editor is unchanged.
 * - Collapsed by default and overlay-only: the panel is positioned absolutely under the editor header, so it covers part
 *   of the editor while it is open and takes no space while it is not. It never changes the editor or the Guest preview
 *   dimensions and nothing is docked or pinned.
 * - No data of its own: it lists the catalogue the editor already loaded (`catalogue`, see `lib/menu/product-navigator.ts`)
 *   and makes no request, so opening it is instant and cannot fail. A catalogue that could not be read never gets this
 *   far: the editor shows its own error and Retry instead of the header.
 * - Every way to another product is a real `<Link>` to the existing `/menu/products/[id]` route (with the Menu context of
 *   the URL), never a router call. That is what keeps deep links and Back / Forward working AND routes each of them
 *   through the document-level unsaved-changes guard (`useUnsavedChangesGuard`), which confirms any in-app link click while
 *   the editor holds unsaved work. The current product is a button that only closes the panel.
 */

const DESKTOP_QUERY = '(min-width: 1024px)';
const subscribeDesktop = (notify: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};
const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;
const noDesktop = () => false;

/** Name shown for a product: the translation the Staff UI already uses in the Menu list. */
const productName = (product: Product) => product.translation.name;

/** The id of a form that does not exist: an input pointing at it has no form owner (no implicit Save on Enter). */
const NO_FORM = 'product-navigator-no-form';

export interface ProductNavigatorProps {
  catalogue: NavigatorCatalogue;
  currentProductId: string;
  menuName: string;
  /** The editor URL of a product, carrying the Menu context the current URL carries. */
  hrefFor: (product: Product) => string;
}

export function ProductNavigator(props: ProductNavigatorProps) {
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, noDesktop);
  if (!desktop) return null;
  return <DesktopProductNavigator {...props} />;
}

function ChevronIcon({ direction }: { direction: 'previous' | 'next' }) {
  // Drawn for left-to-right; mirrored in right-to-left, where "previous" points right.
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className={`size-4 ${direction === 'next' ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180'}`}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

const CONTROL_CLASS =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-primary shadow-sm outline-none transition-colors hover:border-primary/30 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring';

function DesktopProductNavigator({ catalogue, currentProductId, menuName, hrefFor }: ProductNavigatorProps) {
  const { t } = useStaffI18n();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(NAVIGATOR_ALL_CATEGORIES);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [maxHeight, setMaxHeight] = useState<number | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const titleId = useId();
  const helpId = useId();

  const siblings = useMemo(() => navigatorSiblings(catalogue, currentProductId), [catalogue, currentProductId]);
  const counts = useMemo(() => categoryProductCounts(catalogue), [catalogue]);
  // A Category that is no longer in this Menu (the product moved) is the same as "All categories".
  const effectiveCategory = catalogue.categories.some((category) => category.id === categoryFilter)
    ? categoryFilter
    : NAVIGATOR_ALL_CATEGORIES;
  const filters = useMemo(() => ({ search, categoryId: effectiveCategory }), [search, effectiveCategory]);
  const groups = useMemo(() => filterNavigator(catalogue, filters), [catalogue, filters]);
  const shown = groups.reduce((sum, group) => sum + group.products.length, 0);
  const total = catalogue.products.length;
  const filtered = hasActiveNavigatorFilters(filters);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    setSearch('');
    setCategoryFilter(NAVIGATOR_ALL_CATEGORIES);
    setActiveRowId(null);
    setOpening(null);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // Dismissal: Escape anywhere, a press outside the controls, or focus moving on (Tab) to something outside them.
  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A confirm / editor dialog layered above owns Escape.
      if (document.querySelector('[data-staff-dialog]')) return;
      event.preventDefault();
      close(true);
    }
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close(false);
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, close]);

  // Focus: into the search box on open. The list is scrolled to the current product inside itself (the page is not scrolled).
  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus({ preventScroll: true });
    const list = listRef.current;
    const current = list?.querySelector<HTMLElement>('[data-current-row]');
    if (list && current) list.scrollTop = Math.max(0, current.offsetTop - list.clientHeight / 2 + current.offsetHeight / 2);
  }, [open]);

  // The panel never grows past the viewport: its height is what is left below the (sticky) header, re-measured while the
  // page scrolls or resizes because the header is only stuck once the page has scrolled.
  useLayoutEffect(() => {
    if (!open) return undefined;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = panelRef.current?.getBoundingClientRect().top;
      if (top !== undefined) setMaxHeight(Math.max(240, Math.floor(window.innerHeight - top - 12)));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
    };
  }, [open]);

  function rowElements(): HTMLElement[] {
    return Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-nav-row]') ?? []);
  }

  function focusRow(element: HTMLElement | undefined) {
    if (!element) return;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const rows = rowElements();
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (index < 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(rows[Math.min(rows.length - 1, index + 1)]);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (index === 0) searchRef.current?.focus();
      else focusRow(rows[index - 1]);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusRow(rows[0]);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusRow(rows[rows.length - 1]);
    }
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter must never reach the editor form (it would Save); it moves to the results instead.
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      const rows = rowElements();
      focusRow(rows.find((row) => row.dataset.activeRow === 'true') ?? rows[0]);
    }
  }

  const tabbableId = activeRowId && groups.some((group) => group.products.some((p) => p.id === activeRowId))
    ? activeRowId
    : groups.some((group) => group.products.some((p) => p.id === currentProductId))
      ? currentProductId
      : (groups[0]?.products[0]?.id ?? null);

  function rowContent(product: Product, current: boolean): ReactNode {
    const hidden = product.status === 'INACTIVE';
    const soldOut = product.availability === 'SOLD_OUT';
    return (
      <>
        {/* `dir="auto"` on the column: the status lines under a name follow the name's own direction (a Latin name in the
            Arabic UI is left-aligned, so its status must not jump to the other side). */}
        <span dir="auto" className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span data-nav-name title={productName(product)} className="line-clamp-2 text-sm font-medium text-foreground [overflow-wrap:anywhere]">
            {productName(product)}
          </span>
          {hidden || soldOut ? (
            <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
              {hidden ? <span>{t('product.navigator.hidden')}</span> : null}
              {soldOut ? <span>{t('product.navigator.soldOut')}</span> : null}
            </span>
          ) : null}
        </span>
        {current ? (
          <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
            {t('product.navigator.current')}
          </span>
        ) : null}
      </>
    );
  }

  const rowClass = (current: boolean) =>
    `flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
      current ? 'border-primary/40 bg-accent' : 'border-transparent hover:bg-muted'
    }`;

  const previous = siblings?.previous ?? null;
  const next = siblings?.next ?? null;
  const categoryName = siblings?.category.translation.name ?? '';

  return (
    <div
      ref={rootRef}
      className="contents"
      onBlur={(event) => {
        // Tab (or a click on another control) moving on to something outside the navigator closes it.
        const to = event.relatedTarget as Node | null;
        if (open && to && !rootRef.current?.contains(to)) close(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        title={t('product.navigator.openTitle')}
        data-product-navigator-trigger
        onClick={() => (open ? close(true) : setOpen(true))}
        className={`inline-flex min-h-9 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold shadow-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${
          open ? 'border-primary bg-accent text-primary' : 'border-border bg-background text-primary hover:border-primary/30 hover:bg-accent/40'
        }`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-4">
          <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
        </svg>
        {t('product.navigator.open')}
      </button>

      {open ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={helpId}
          data-product-navigator-panel
          style={maxHeight === null ? undefined : { maxHeight }}
          className="absolute start-4 top-[calc(100%+0.5rem)] z-30 flex w-[min(26rem,calc(100%-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xl"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-sm font-semibold text-foreground">{t('product.navigator.title')}</h2>
              <p dir="auto" className="mt-0.5 truncate text-xs text-muted-foreground">{t('product.navigator.menuScope', { menu: menuName })}</p>
            </div>
            <button
              type="button"
              onClick={() => close(true)}
              aria-label={t('common.close')}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <IconClose className="size-4" />
            </button>
          </div>

          <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
            <div className="relative">
              <IconSearch className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={searchRef}
                form={NO_FORM}
                type="search"
                value={search}
                maxLength={100}
                onChange={(event) => { setSearch(event.target.value); setOpening(null); }}
                onKeyDown={onSearchKeyDown}
                placeholder={t('product.navigator.searchPlaceholder')}
                aria-label={t('product.navigator.searchLabel')}
                className="ps-9"
              />
            </div>
            <Select
              form={NO_FORM}
              value={effectiveCategory}
              onChange={(event) => { setCategoryFilter(event.target.value); setOpening(null); }}
              aria-label={t('product.navigator.categoryLabel')}
            >
              <option value={NAVIGATOR_ALL_CATEGORIES}>{t('product.navigator.allCategories')}</option>
              {catalogue.categories.filter((category) => (counts.get(category.id) ?? 0) > 0).map((category) => (
                <option key={category.id} value={category.id}>
                  {t('product.navigator.categoryOption', { name: category.translation.name, count: counts.get(category.id) ?? 0 })}
                </option>
              ))}
            </Select>
          </div>

          <p role="status" aria-live="polite" className="px-4 pt-2 text-xs text-muted-foreground">
            {opening !== null
              ? t('product.navigator.opening', { name: opening })
              : shown === 0
                ? t('product.navigator.noMatch')
                : total === 1 && !filtered
                  ? t('product.navigator.onlyOne')
                  : t('product.navigator.count', { shown, total })}
          </p>

          <div
            ref={listRef}
            role="group"
            aria-label={t('product.navigator.listLabel')}
            aria-busy={opening !== null}
            onKeyDown={onListKeyDown}
            className="relative min-h-0 flex-1 overflow-y-auto px-2 py-2"
          >
            {shown === 0 ? (
              <div className="flex flex-col items-start gap-2 px-2 py-3">
                {filtered ? (
                  <button
                    type="button"
                    onClick={() => { setSearch(''); setCategoryFilter(NAVIGATOR_ALL_CATEGORIES); searchRef.current?.focus(); }}
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-primary outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t('product.navigator.clearFilters')}
                  </button>
                ) : null}
              </div>
            ) : (
              groups.map((group) => (
                <section key={group.category.id} aria-labelledby={`${panelId}-${group.category.id}`} className="mb-2 last:mb-0">
                  <h3
                    id={`${panelId}-${group.category.id}`}
                    dir="auto"
                    className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground [overflow-wrap:anywhere]"
                  >
                    {group.category.translation.name}
                  </h3>
                  <ul className="flex flex-col gap-0.5">
                    {group.products.map((product) => {
                      const current = product.id === currentProductId;
                      const tabIndex = product.id === tabbableId ? 0 : -1;
                      return (
                        <li key={product.id}>
                          {current ? (
                            <button
                              type="button"
                              data-nav-row
                              data-current-row
                              data-active-row={tabIndex === 0}
                              aria-current="true"
                              tabIndex={tabIndex}
                              onFocus={() => setActiveRowId(product.id)}
                              onClick={() => close(true)}
                              className={rowClass(true)}
                            >
                              {rowContent(product, true)}
                            </button>
                          ) : (
                            <Link
                              href={hrefFor(product)}
                              prefetch={false}
                              data-nav-row
                              data-active-row={tabIndex === 0}
                              tabIndex={tabIndex}
                              onFocus={() => setActiveRowId(product.id)}
                              onClick={(event) => {
                                // The unsaved-changes guard (a document-level capture listener) has already confirmed, or
                                // cancelled and stopped, this click before it gets here.
                                if (isPlainPrimaryClick(event.nativeEvent)) setOpening(productName(product));
                              }}
                              className={rowClass(false)}
                            >
                              {rowContent(product, false)}
                            </Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))
            )}
          </div>
          <p id={helpId} className="sr-only">{t('product.navigator.help')}</p>
        </div>
      ) : null}

      <span role="group" aria-label={t('product.navigator.group')} className="inline-flex items-center gap-1.5">
        {previous ? (
          <Link href={hrefFor(previous)} prefetch={false} data-product-nav="previous" aria-label={t('product.navigator.previous', { name: productName(previous) })} title={productName(previous)} className={CONTROL_CLASS}>
            <ChevronIcon direction="previous" />
          </Link>
        ) : (
          <button type="button" disabled data-product-nav="previous" aria-label={t('product.navigator.noPrevious', { category: categoryName })} className={`${CONTROL_CLASS} cursor-not-allowed opacity-50 hover:border-border hover:bg-background`}>
            <ChevronIcon direction="previous" />
          </button>
        )}
        {siblings ? (
          <span data-product-nav-position className="min-w-9 text-center text-xs tabular-nums text-muted-foreground" title={t('product.navigator.position', { position: siblings.position, total: siblings.total, category: categoryName })}>
            <bdi>{siblings.position}/{siblings.total}</bdi>
          </span>
        ) : null}
        {next ? (
          <Link href={hrefFor(next)} prefetch={false} data-product-nav="next" aria-label={t('product.navigator.next', { name: productName(next) })} title={productName(next)} className={CONTROL_CLASS}>
            <ChevronIcon direction="next" />
          </Link>
        ) : (
          <button type="button" disabled data-product-nav="next" aria-label={t('product.navigator.noNext', { category: categoryName })} className={`${CONTROL_CLASS} cursor-not-allowed opacity-50 hover:border-border hover:bg-background`}>
            <ChevronIcon direction="next" />
          </button>
        )}
      </span>
    </div>
  );
}
