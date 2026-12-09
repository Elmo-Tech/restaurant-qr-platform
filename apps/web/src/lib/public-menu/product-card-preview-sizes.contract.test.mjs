import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Phase 6A-10 review, PR 1: the Staff Guest preview wraps long size names (the preview card is narrower than a phone), and the
// Guest Menu card must keep its one-line ellipsis. `wrapSizes` is a preview-only prop, off by default, like `compact`.
const root = new URL('../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const card = read('app/q/[publicCode]/ProductCard.tsx');
const preview = read('app/staff/restaurants/[restaurantId]/menu/products/ProductPreview.tsx');
const guestUses = ['app/q/[publicCode]/MenuSections.tsx'].map((path) => [path, read(path)]);

test('wrapSizes is a prop of the shared card that is off by default', () => {
  assert.match(card, /wrapSizes = false,/);
  assert.match(card, /wrapSizes\?: boolean;/);
});

test('with wrapSizes off the size row keeps the Guest Menu classes exactly', () => {
  assert.ok(card.includes("`min-w-0 font-semibold text-g-text-2 ${wrapSizes ? 'break-words' : 'truncate'}`"));
  assert.ok(card.includes("`flex flex-col items-end gap-1 ${wrapSizes ? 'ms-auto' : 'max-w-[60%]'}`"));
  assert.ok(card.includes("`flex items-baseline gap-2 text-[13px] md:text-sm ${wrapSizes ? 'flex-wrap' : ''}`"));
});

test('only the Staff preview turns wrapping on', () => {
  assert.match(preview, /<ProductCard[\s\S]*?wrapSizes\s*\/>/);
  for (const [path, source] of guestUses) assert.ok(!source.includes('wrapSizes'), `${path} must not opt in`);
});
