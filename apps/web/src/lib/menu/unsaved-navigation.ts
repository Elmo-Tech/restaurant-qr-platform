/**
 * Phase 6A-1: when does a click on a link take the user OUT of the page they have unsaved work on? Pure decision
 * logic for `use-unsaved-changes-guard.ts`, kept apart so it can be unit tested without a browser.
 */

export interface ClickLike {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export interface AnchorLike {
  /** The resolved absolute URL (`HTMLAnchorElement.href`). */
  href: string;
  target?: string | null;
  /** `HTMLAnchorElement.download`: a non-empty value turns the click into a download. */
  download?: string | null;
}

/** A plain primary-button click that the page itself would act on (not a new-tab / download gesture). */
export function isPlainPrimaryClick(event: ClickLike): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * True when following `anchor` replaces the current document: a same-tab http(s) link whose path or query differs
 * from `currentHref` (a hash-only change stays on the page), or any other origin. New-tab, download and non-http
 * links (mailto:, tel:, javascript:) never leave.
 */
export function anchorLeavesPage(anchor: AnchorLike, currentHref: string): boolean {
  if (anchor.download) return false;
  if (anchor.target && anchor.target !== '_self') return false;
  let target: URL;
  let current: URL;
  try {
    target = new URL(anchor.href);
    current = new URL(currentHref);
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
  if (target.origin !== current.origin) return true;
  return target.pathname !== current.pathname || target.search !== current.search;
}
