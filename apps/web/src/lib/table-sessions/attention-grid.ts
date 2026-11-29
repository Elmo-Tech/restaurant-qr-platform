import type { TableBoardRow } from './types.ts';

/**
 * Tables T2 (Attention-first Grid): the pure rules behind the Tables grid's order,
 * filters, counts and search. No React, no network, no new data: everything is
 * derived from the table list and the sessions board the Backend already returned.
 * Nothing here decides what a table may do; the Backend stays the authority.
 */

/** The minimum a grid entry needs: the table as listed, and its board row (null when unknown). */
export interface GridEntry {
  table: { id: string; tableNumber: string; status: 'ACTIVE' | 'INACTIVE' };
  board: TableBoardRow | null;
}

/**
 * Where a table sits in the attention order. Session state comes first, so a table
 * deactivated while its session is still open keeps the session's group.
 *
 *  - `pending`    an open session with at least one order awaiting acceptance
 *  - `occupied`   an open session, nothing awaiting acceptance
 *  - `available`  no open session; the table is active and guests may order
 *  - `closed`     no open session; ordering is locked until staff open one
 *  - `inactive`   no open session; the table itself is inactive
 *  - `unknown`    no board row (sessions not viewable, still loading, or a table newer than the board)
 */
export type AttentionGroup = 'pending' | 'occupied' | 'available' | 'closed' | 'inactive' | 'unknown';

export const ATTENTION_GROUPS: readonly AttentionGroup[] = [
  'pending',
  'occupied',
  'available',
  'closed',
  'inactive',
  'unknown',
];

export function attentionGroupOf(entry: GridEntry): AttentionGroup {
  const board = entry.board;
  if (!board) return 'unknown';
  if (board.openSession) return board.openSession.pendingOrderCount > 0 ? 'pending' : 'occupied';
  if (entry.table.status !== 'ACTIVE' || board.ordering === 'UNAVAILABLE') return 'inactive';
  return board.ordering === 'CLOSED_BY_STAFF' ? 'closed' : 'available';
}

/** Arabic-Indic (U+0660..) and Extended Arabic-Indic / Persian (U+06F0..) digits read as ASCII digits. */
export function normalizeDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural order of table numbers: "2" before "10", "A2" before "A10"; equal numbers fall back to the id. */
export function compareTableNumbers(a: GridEntry['table'], b: GridEntry['table']): number {
  return (
    collator.compare(normalizeDigits(a.tableNumber), normalizeDigits(b.tableNumber)) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

/**
 * The attention order: by group, then by table number. Deliberately NOT by counts
 * or by time, so a table only moves when its group changes; a waiter looking for
 * "table 12" finds it in the same place on every refresh of the same situation.
 */
export function sortForAttention<E extends GridEntry>(entries: readonly E[]): E[] {
  const rank = (entry: GridEntry) => ATTENTION_GROUPS.indexOf(attentionGroupOf(entry));
  return [...entries].sort((a, b) => rank(a) - rank(b) || compareTableNumbers(a.table, b.table));
}

/** Search by table number. Case-insensitive, ignores surrounding spaces, accepts Arabic-Indic digits. */
export function matchesTableSearch(entry: GridEntry, query: string): boolean {
  const needle = normalizeDigits(query.trim()).toLowerCase();
  if (needle === '') return true;
  return normalizeDigits(entry.table.tableNumber).toLowerCase().includes(needle);
}

/**
 * Status filters. `open` counts every open session (pending ones included), so its
 * count is exactly the number of open sessions; the other filters are the groups
 * above. A table without a board row is only in `all`.
 */
export type TableFilter = 'all' | 'pending' | 'open' | 'available' | 'closed' | 'inactive';

export const TABLE_FILTERS: readonly TableFilter[] = ['all', 'pending', 'open', 'available', 'closed', 'inactive'];

export function matchesTableFilter(entry: GridEntry, filter: TableFilter): boolean {
  if (filter === 'all') return true;
  const group = attentionGroupOf(entry);
  if (filter === 'open') return group === 'pending' || group === 'occupied';
  return group === filter;
}

/** One count per filter over the given entries (pass the searched entries so a count equals what the filter shows). */
export function countTableFilters(entries: readonly GridEntry[]): Record<TableFilter, number> {
  const counts = Object.fromEntries(TABLE_FILTERS.map((filter) => [filter, 0])) as Record<TableFilter, number>;
  for (const entry of entries) {
    for (const filter of TABLE_FILTERS) {
      if (matchesTableFilter(entry, filter)) counts[filter] += 1;
    }
  }
  return counts;
}

/** Tables with orders awaiting acceptance, and how many such orders the board reports in total. */
export function pendingSummary(entries: readonly GridEntry[]): { tables: number; orders: number } {
  let tables = 0;
  let orders = 0;
  for (const entry of entries) {
    const pending = entry.board?.openSession?.pendingOrderCount ?? 0;
    if (pending > 0) {
      tables += 1;
      orders += pending;
    }
  }
  return { tables, orders };
}

/**
 * Interaction safety during polling. While someone is using the grid, `held` is the
 * order they were looking at: cards keep their positions (their CONTENT still
 * updates), tables that left the current result disappear in place, and new ones
 * are appended at the end in attention order. With nothing held the attention
 * order applies immediately.
 */
export function reconcileDisplayOrder(held: readonly string[] | null, desired: readonly string[]): string[] {
  if (held === null) return [...desired];
  const wanted = new Set(desired);
  const kept = held.filter((id) => wanted.has(id));
  const keptSet = new Set(kept);
  return [...kept, ...desired.filter((id) => !keptSet.has(id))];
}

export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
