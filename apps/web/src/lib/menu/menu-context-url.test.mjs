import test from 'node:test';
import assert from 'node:assert/strict';
import {
  menuContextQuery,
  menuPageHref,
  parseMenuContext,
  replaceMenuContextInSearch,
  resolveMenuContext,
  withMenuContext,
} from './menu-context-url.ts';
import { ALL_PRODUCTS } from './all-products.ts';

const NONE = { search: '', status: 'ALL', availability: 'ALL' };
const parse = (query, legacy = false) => parseMenuContext(new URLSearchParams(query), { legacy });
const ctx = (overrides = {}) => ({ menuId: null, categoryId: null, filters: NONE, ...overrides });

const CATALOGUE = {
  menus: [{ id: 'menu-a' }, { id: 'menu-b' }],
  categories: [
    { id: 'cat-1', menuId: 'menu-a' },
    { id: 'cat-2', menuId: 'menu-a' },
    { id: 'cat-3', menuId: 'menu-b' },
  ],
};

/* ---------------------------------------------------------------- parse */

test('a full query parses into menu, category, search and both filters', () => {
  assert.deepEqual(parse('menu=menu-a&category=cat-2&q=burger&status=INACTIVE&availability=SOLD_OUT'), {
    menuId: 'menu-a',
    categoryId: 'cat-2',
    filters: { search: 'burger', status: 'INACTIVE', availability: 'SOLD_OUT' },
  });
});

test('`category=all` is the All products view; the in-memory sentinel never appears in a URL', () => {
  assert.equal(parse('menu=menu-a&category=all').categoryId, ALL_PRODUCTS);
  assert.equal(menuContextQuery(ctx({ menuId: 'menu-a', categoryId: ALL_PRODUCTS })), 'menu=menu-a&category=all');
  assert.ok(!menuContextQuery(ctx({ menuId: 'menu-a', categoryId: ALL_PRODUCTS })).includes(ALL_PRODUCTS));
});

test('an empty query is the default context', () => {
  assert.deepEqual(parse(''), ctx());
});

test('malformed ids are ignored: wrong characters, too long, empty, markup, path tricks', () => {
  assert.equal(parse('menu=a%20b').menuId, null);
  assert.equal(parse(`menu=${'x'.repeat(65)}`).menuId, null);
  assert.equal(parse('menu=').menuId, null);
  assert.equal(parse('menu=%3Cscript%3E').menuId, null);
  assert.equal(parse('menu=../../etc').menuId, null);
  assert.equal(parse('menu=menu-a&category=%3Cb%3E').categoryId, null);
  // Only the exact lower-case token is the All view; any other spelling is just an (unknown) id that the catalogue rejects.
  assert.notEqual(parse('menu=menu-a&category=ALL').categoryId, ALL_PRODUCTS);
  assert.deepEqual(resolveMenuContext(parse('menu=menu-a&category=ALL'), CATALOGUE), ctx({ menuId: 'menu-a' }));
});

test('a repeated parameter is ambiguous and ignored, never "first wins"', () => {
  assert.equal(parse('menu=menu-a&menu=menu-b').menuId, null);
  assert.equal(parse('menu=menu-a&category=cat-1&category=cat-2').categoryId, null);
  assert.equal(parse('q=a&q=b').filters.search, '');
  assert.equal(parse('status=ACTIVE&status=INACTIVE').filters.status, 'ALL');
  assert.equal(parse('availability=SOLD_OUT&availability=AVAILABLE').filters.availability, 'ALL');
});

test('unknown or differently-cased filter values fall back to "all", they are never passed through', () => {
  assert.equal(parse('status=active').filters.status, 'ALL');
  assert.equal(parse('status=DELETED').filters.status, 'ALL');
  assert.equal(parse('status=ALL').filters.status, 'ALL');
  assert.equal(parse('availability=sold_out').filters.availability, 'ALL');
  assert.equal(parse('availability=1').filters.availability, 'ALL');
  assert.equal(parse('status=ACTIVE&availability=AVAILABLE').filters.status, 'ACTIVE');
  assert.equal(parse('status=ACTIVE&availability=AVAILABLE').filters.availability, 'AVAILABLE');
});

test('a category without a usable menu means nothing', () => {
  assert.equal(parse('category=cat-1').categoryId, null);
  assert.equal(parse('category=all').categoryId, null);
  assert.equal(parse('menu=%3C&category=cat-1').categoryId, null);
});

test('search is trimmed, stripped of control characters and capped at 100 characters', () => {
  assert.equal(parse('q=%20%20burger%20%20').filters.search, 'burger');
  assert.equal(parse('q=bur%0Ager%00').filters.search, 'bur ger');
  assert.equal(parse(`q=${'a'.repeat(250)}`).filters.search.length, 100);
  assert.equal(parse('q=%20%20').filters.search, '');
  assert.equal(parse('q=%D8%A8%D8%B1%D8%AC%D8%B1').filters.search, 'برجر', 'Arabic survives');
});

test('legacy ?menuId=&categoryId= is read on the menu page only, and only when the new name is absent', () => {
  assert.deepEqual(parse('menuId=menu-a&categoryId=cat-1', true), ctx({ menuId: 'menu-a', categoryId: 'cat-1' }));
  assert.deepEqual(parse('menuId=menu-a&categoryId=cat-1', false), ctx(), 'the editor never treats its own categoryId as a return context');
  assert.equal(parse('menu=menu-b&menuId=menu-a', true).menuId, 'menu-b', 'the new name wins');
  assert.equal(parse('menu=%3C&menuId=menu-a', true).menuId, null, 'an unusable new value is not rescued by the legacy twin');
  assert.equal(parse('menu=menu-a&categoryId=cat-1', true).categoryId, 'cat-1', 'legacy category with a new menu is fine');
  assert.equal(parse('menu=menu-a&category=all&categoryId=cat-1', true).categoryId, ALL_PRODUCTS);
});

/* ---------------------------------------------------------------- resolve */

test('valid menu and category of that menu are kept; filters pass through', () => {
  const filters = { search: 'x', status: 'ACTIVE', availability: 'ALL' };
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'menu-a', categoryId: 'cat-2', filters }), CATALOGUE), {
    menuId: 'menu-a',
    categoryId: 'cat-2',
    filters,
  });
});

test('the All products view only needs a valid menu', () => {
  assert.equal(resolveMenuContext(ctx({ menuId: 'menu-b', categoryId: ALL_PRODUCTS }), CATALOGUE).categoryId, ALL_PRODUCTS);
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'gone', categoryId: ALL_PRODUCTS }), CATALOGUE), ctx());
});

test('an unknown menu is dropped together with its category, keeping the filters', () => {
  const filters = { search: 'x', status: 'ALL', availability: 'SOLD_OUT' };
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'gone', categoryId: 'cat-1', filters }), CATALOGUE), ctx({ filters }));
});

test('a deleted category is dropped on its own; the menu stays', () => {
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'menu-a', categoryId: 'deleted' }), CATALOGUE), ctx({ menuId: 'menu-a' }));
});

test('a category of a different menu is an incompatible pair: the category is dropped, never the menu switched', () => {
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'menu-a', categoryId: 'cat-3' }), CATALOGUE), ctx({ menuId: 'menu-a' }));
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'menu-b', categoryId: 'cat-1' }), CATALOGUE), ctx({ menuId: 'menu-b' }));
});

test('an empty catalogue resolves to the default context', () => {
  assert.deepEqual(resolveMenuContext(ctx({ menuId: 'menu-a', categoryId: 'cat-1' }), { menus: [], categories: [] }), ctx());
});

/* ---------------------------------------------------------------- build */

test('the canonical query has a fixed order and omits every default', () => {
  assert.equal(menuContextQuery(ctx()), '');
  assert.equal(menuContextQuery(ctx({ menuId: 'menu-a' })), 'menu=menu-a');
  assert.equal(
    menuContextQuery(ctx({ menuId: 'menu-a', categoryId: 'cat-1', filters: { search: 'cola', status: 'INACTIVE', availability: 'SOLD_OUT' } })),
    'menu=menu-a&category=cat-1&q=cola&status=INACTIVE&availability=SOLD_OUT',
  );
  assert.equal(menuContextQuery(ctx({ filters: { search: '', status: 'ACTIVE', availability: 'ALL' } })), 'status=ACTIVE');
});

test('a category without a menu is never written', () => {
  assert.equal(menuContextQuery(ctx({ categoryId: 'cat-1' })), '');
});

test('search text is encoded and survives a round trip, including Arabic, ampersands and spaces', () => {
  for (const search of ['mint lemonade', 'a&b=c', 'برجر لحم', '100% #1', 'x+y']) {
    const context = ctx({ menuId: 'menu-a', categoryId: ALL_PRODUCTS, filters: { search, status: 'ALL', availability: 'ALL' } });
    assert.deepEqual(parse(menuContextQuery(context)), context, search);
  }
});

test('a 100-character search round trips through menu, editor and mirrored URLs', () => {
  const search = 'a&ب '.repeat(25).trimEnd() + 'z';
  assert.equal(search.length, 100);
  const context = ctx({ menuId: 'menu-b', categoryId: 'cat-3', filters: { search, status: 'ACTIVE', availability: 'AVAILABLE' } });
  const urls = [
    menuPageHref('r1', context),
    withMenuContext('/editor', context, { categoryId: 'cat-3' }),
    `/menu?${replaceMenuContextInSearch('?utm=keep&q=old', context)}`,
  ];
  for (const url of urls) {
    assert.deepEqual(resolveMenuContext(parse(new URL(url, 'https://example.test').search), CATALOGUE), context);
  }
});

test('build then parse is the identity for every valid context', () => {
  for (const status of ['ALL', 'ACTIVE', 'INACTIVE']) {
    for (const availability of ['ALL', 'AVAILABLE', 'SOLD_OUT']) {
      for (const categoryId of [null, ALL_PRODUCTS, 'cat-1']) {
        const context = ctx({ menuId: 'menu-a', categoryId, filters: { search: 'q', status, availability } });
        assert.deepEqual(parse(menuContextQuery(context)), context);
      }
    }
  }
});

test('withMenuContext keeps the page\'s own parameters first and appends the context', () => {
  const context = ctx({ menuId: 'menu-a', categoryId: ALL_PRODUCTS, filters: { search: 'cola', status: 'ALL', availability: 'SOLD_OUT' } });
  assert.equal(
    withMenuContext('/staff/restaurants/r1/menu/products/p1', context, { categoryId: 'cat-2' }),
    '/staff/restaurants/r1/menu/products/p1?categoryId=cat-2&menu=menu-a&category=all&q=cola&availability=SOLD_OUT',
  );
  assert.equal(withMenuContext('/x', ctx()), '/x', 'nothing to carry, nothing appended');
  assert.equal(withMenuContext('/x', ctx(), { created: '1' }), '/x?created=1');
});

test('menuPageHref is the plain menu URL for the default context and a restoring URL otherwise', () => {
  assert.equal(menuPageHref('r1', ctx()), '/staff/restaurants/r1/menu');
  assert.equal(
    menuPageHref('r1', ctx({ menuId: 'menu-a', categoryId: 'cat-1' })),
    '/staff/restaurants/r1/menu?menu=menu-a&category=cat-1',
  );
});

test('replaceMenuContextInSearch swaps the owned and legacy parameters and keeps everything else', () => {
  const context = ctx({ menuId: 'menu-b', categoryId: ALL_PRODUCTS });
  assert.equal(replaceMenuContextInSearch('?menu=menu-a&category=cat-1&q=old&utm=1', context), 'utm=1&menu=menu-b&category=all');
  assert.equal(replaceMenuContextInSearch('menuId=menu-a&categoryId=cat-1', context), 'menu=menu-b&category=all');
  assert.equal(replaceMenuContextInSearch('', ctx()), '');
  assert.equal(replaceMenuContextInSearch('?q=x&status=ACTIVE', ctx()), '');
});
