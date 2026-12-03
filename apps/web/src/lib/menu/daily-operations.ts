import type { Product } from './types';

/**
 * Phase 6A-3 (Daily Operations Strip): the pure rules behind the strip above the Product list. No React, no network.
 *
 * Counts come ONLY from the products that are loaded for the scope on screen (one Category, or "All products" of the
 * Menu) and only while that list is known to be current. Availability (SOLD_OUT) and visibility (INACTIVE) are two
 * independent facts: a product can be both, and then it is counted under both -- the counts are never summed into one
 * "problem" number. No stock figure, forecast or estimate exists anywhere here.
 */

export interface DailyOperationsCounts {
  /** Products that are temporarily sold out (availability SOLD_OUT), whatever their visibility. */
  soldOut: number;
  /** Products hidden from the guest menu (status INACTIVE), whatever their availability. */
  hidden: number;
}

/**
 * The strip's counts, or `null` when the strip must not show:
 *   - the list is not loaded yet (`products === null`) or the last load failed (`failed`: whatever is still on screen
 *     may be older than the Backend, so no count is claimed -- the list itself shows the failure and Retry);
 *   - there is nothing to act on (no sold-out and no hidden product).
 */
export function deriveDailyOperations(
  products: readonly Product[] | null,
  { failed }: { failed: boolean },
): DailyOperationsCounts | null {
  if (products === null || failed) return null;
  let soldOut = 0;
  let hidden = 0;
  for (const product of products) {
    if (product.availability === 'SOLD_OUT') soldOut += 1;
    if (product.status === 'INACTIVE') hidden += 1;
  }
  return soldOut === 0 && hidden === 0 ? null : { soldOut, hidden };
}

/** The Product list's own filters (the strip adds no filter of its own). */
export interface ListFilters {
  search: string;
  status: 'ALL' | 'ACTIVE' | 'INACTIVE';
  availability: 'ALL' | 'AVAILABLE' | 'SOLD_OUT';
}

export type OperationsChip = 'soldOut' | 'hidden';

/** A chip reads as "on" while its own filter is applied (whatever the other filters say). */
export function isChipActive(chip: OperationsChip, filters: ListFilters): boolean {
  return chip === 'soldOut' ? filters.availability === 'SOLD_OUT' : filters.status === 'INACTIVE';
}

/**
 * What a tap on a chip does, using only the list's existing filters:
 *   - off -> "show exactly these products": its filter on, the search and the OTHER filter cleared, so the rows shown
 *     are the products the chip counted;
 *   - on  -> its own filter cleared (the search and the other filter are left as they are).
 */
export function toggleChip(chip: OperationsChip, filters: ListFilters): ListFilters {
  if (isChipActive(chip, filters)) {
    return chip === 'soldOut' ? { ...filters, availability: 'ALL' } : { ...filters, status: 'ALL' };
  }
  return chip === 'soldOut'
    ? { search: '', status: 'ALL', availability: 'SOLD_OUT' }
    : { search: '', status: 'INACTIVE', availability: 'ALL' };
}
