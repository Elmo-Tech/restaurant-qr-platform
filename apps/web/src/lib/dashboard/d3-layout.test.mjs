import test from 'node:test';
import assert from 'node:assert/strict';
import { liveSectionsGrid, tileLayout } from './layout.ts';

/** Places tiles (with their column spans) into `columns` columns and reports the unused cells of every row. */
function emptyCells(count, columns, spanOf) {
  let used = 0;
  let empty = 0;
  for (let index = 0; index < count; index++) {
    const span = Math.min(spanOf(index), columns);
    if (used + span > columns) { empty += columns - used; used = 0; }
    used += span;
    if (used === columns) used = 0;
  }
  return empty + (used === 0 ? 0 : columns - used);
}

const spanFor = (layout, breakpoint) => (index) => {
  const classes = layout.span(index).split(' ').filter(Boolean);
  const xl = classes.find((name) => name.startsWith('xl:col-span-'));
  if (breakpoint === 'xl' && xl) return Number(xl.slice('xl:col-span-'.length));
  return classes.includes('sm:col-span-2') ? 2 : 1;
};

test('status tiles leave no empty cell at the phone, tablet and desktop layouts for every tile count', () => {
  for (let count = 1; count <= 9; count++) {
    const layout = tileLayout(count);
    assert.equal(emptyCells(count, 1, () => 1), 0, `${count} tiles on a phone`);
    if (count > 1) assert.equal(emptyCells(count, 2, spanFor(layout, 'sm')), 0, `${count} tiles on a tablet`);
    assert.equal(emptyCells(count, layout.xlColumns, spanFor(layout, 'xl')), 0, `${count} tiles on a desktop (${layout.xlColumns} columns)`);
  }
});

test('status tiles keep a readable column count: three for 3 or 5+, two for 2 and 4, one for a single tile', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((count) => tileLayout(count).xlColumns), [1, 2, 3, 2, 3, 3, 3]);
  assert.match(tileLayout(5).grid, /xl:grid-cols-3/);
  assert.match(tileLayout(4).grid, /xl:grid-cols-2/);
  assert.doesNotMatch(tileLayout(1).grid, /grid-cols-[23]/);
});

test('the two live sections share two columns only when both exist', () => {
  assert.match(liveSectionsGrid(true, true), /xl:grid-cols-2/);
  assert.doesNotMatch(liveSectionsGrid(true, false), /xl:grid-cols-/);
  assert.doesNotMatch(liveSectionsGrid(false, true), /xl:grid-cols-/);
});
