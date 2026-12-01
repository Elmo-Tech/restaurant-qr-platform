/**
 * Dashboard D3: layout rules that depend on what this member actually sees. Pure, so the "no empty column" rules are
 * unit-tested. The approved hierarchy (urgent work, operational state, recent items, analytics) is the DOM order;
 * these helpers only choose columns inside a level.
 */

/** The Active tables and Latest orders sections: two columns only when BOTH render; one takes the full width. */
export function liveSectionsGrid(showTables: boolean, showOrders: boolean): string {
  return `grid grid-cols-1 gap-6 ${showTables && showOrders ? 'xl:grid-cols-2' : ''}`.trim();
}

/**
 * The status tiles adapt to how many the member sees (package channels, QR and session visibility vary): no empty
 * cell. Two columns from `sm`; from `xl` three columns (two when there are 2 or 4 tiles) and the last tile spans what
 * a short final row leaves.
 */
export function tileLayout(count: number): { grid: string; span: (index: number) => string; xlColumns: number } {
  const xlColumns = count === 1 ? 1 : count === 3 || count >= 5 ? 3 : 2;
  const xlRemainder = count % xlColumns;
  const xlSpan = xlRemainder === 0 ? 1 : xlColumns - xlRemainder + 1;
  const SM = 'sm:col-span-2';
  const XL = { 1: 'xl:col-span-1', 2: 'xl:col-span-2', 3: 'xl:col-span-3' } as const;
  return {
    xlColumns,
    grid: `grid grid-cols-1 gap-3 ${count > 1 ? 'sm:grid-cols-2' : ''} ${xlColumns === 3 ? 'xl:grid-cols-3' : xlColumns === 2 ? 'xl:grid-cols-2' : ''}`.replace(/\s+/g, ' ').trim(),
    span: (index) =>
      index !== count - 1 ? '' : `${count % 2 === 1 && count > 1 ? SM : ''} ${XL[xlSpan as 1 | 2 | 3]}`.trim(),
  };
}
