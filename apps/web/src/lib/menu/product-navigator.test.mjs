import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NAVIGATOR_ALL_CATEGORIES,
  categoryProductCounts,
  filterNavigator,
  hasActiveNavigatorFilters,
  matchesNavigatorSearch,
  navigatorSiblings,
  normalizeSearch,
  scopeCatalogue,
} from './product-navigator.ts';

const category = (id, menuId, order, name) => ({ id, menuId, status: 'ACTIVE', displayOrder: order, imageAssetPath: null, translation: { locale: 'en', name, description: null } });
const product = (id, categoryId, order, name, extra = {}) => ({
  id, publicId: `p-${id}`, categoryId, status: 'ACTIVE', availability: 'AVAILABLE', basePrice: '10.00', primaryImageAssetPath: null,
  displayOrder: order, allowCustomerNotes: true, featured: false, discount: null, translation: { locale: 'en', name, description: extra.description ?? null },
});

const CATEGORIES = [
  category('c-drinks', 'm1', 1, 'Drinks'),
  category('c-mains', 'm1', 0, 'Mains'),
  category('c-other-menu', 'm2', 0, 'Breakfast'),
];
const PRODUCTS = [
  product('p3', 'c-drinks', 1, 'Cola'),
  product('p1', 'c-mains', 0, 'Burger', { description: 'Beef and cheese' }),
  product('p2', 'c-mains', 1, 'Shawarma'),
  product('p4', 'c-drinks', 0, 'Mint Lemonade'),
  product('p5', 'c-other-menu', 0, 'Eggs'),
  product('p6', 'c-mains', 1, 'Falafel'), // same displayOrder as p2: name breaks the tie
];

const scope = (currentId = 'p1', overrides = {}) =>
  scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: overrides.current ?? PRODUCTS.find((p) => p.id === currentId) });

test('the scope is the current product\'s Menu, in Category then product then name order', () => {
  const s = scope();
  assert.equal(s.menuId, 'm1');
  assert.deepEqual(s.categories.map((c) => c.id), ['c-mains', 'c-drinks']);
  assert.deepEqual(s.products.map((p) => p.id), ['p1', 'p6', 'p2', 'p4', 'p3']);
  assert.ok(!s.products.some((p) => p.id === 'p5'), 'a product of another Menu is not listed');
});

test('the editor\'s own copy of the current product replaces the catalogue row (a saved rename shows at once)', () => {
  const renamed = { ...PRODUCTS[1], translation: { ...PRODUCTS[1].translation, name: 'Double Burger' } };
  const s = scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: renamed });
  assert.equal(s.products.find((p) => p.id === 'p1').translation.name, 'Double Burger');
  assert.equal(s.products.length, 5);
});

test('a current product the catalogue does not hold yet is still listed', () => {
  const fresh = product('p9', 'c-drinks', 5, 'Tea');
  const s = scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: fresh });
  assert.ok(s.products.some((p) => p.id === 'p9'));
});

test('a saved Category change moves the product into the new Category\'s group', () => {
  const moved = { ...PRODUCTS[1], categoryId: 'c-drinks', displayOrder: 9 };
  const s = scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: moved });
  assert.equal(s.products.at(-1).id, 'p1');
});

test('no navigator without a current product or without its Category in the catalogue', () => {
  assert.equal(scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: null }), null);
  assert.equal(scopeCatalogue({ categories: [], products: PRODUCTS, current: PRODUCTS[0] }), null);
  assert.equal(scopeCatalogue({ categories: CATEGORIES, products: PRODUCTS, current: product('x', 'c-unknown', 0, 'Ghost') }), null);
});

test('search ignores case, needs every word, and also reads the description', () => {
  const s = scope();
  const ids = (search, categoryId = NAVIGATOR_ALL_CATEGORIES) => filterNavigator(s, { search, categoryId }).flatMap((g) => g.products.map((p) => p.id));
  assert.deepEqual(ids('BURGER'), ['p1']);
  assert.deepEqual(ids('beef cheese'), ['p1']);
  assert.deepEqual(ids('cheese beef'), ['p1']);
  assert.deepEqual(ids('beef falafel'), []);
  assert.deepEqual(ids('  '), ['p1', 'p6', 'p2', 'p4', 'p3']);
  assert.deepEqual(ids('mint'), ['p4']);
});

test('the Category filter narrows to one Category and combines with search', () => {
  const s = scope();
  const groups = filterNavigator(s, { search: '', categoryId: 'c-drinks' });
  assert.deepEqual(groups.map((g) => g.category.id), ['c-drinks']);
  assert.deepEqual(groups[0].products.map((p) => p.id), ['p4', 'p3']);
  assert.deepEqual(filterNavigator(s, { search: 'cola', categoryId: 'c-mains' }), []);
  assert.deepEqual(filterNavigator(s, { search: 'cola', categoryId: 'c-drinks' }).map((g) => g.products.length), [1]);
  // A Category id of another Menu (or an unknown one) matches nothing: never a leak across Menus.
  assert.deepEqual(filterNavigator(s, { search: '', categoryId: 'c-other-menu' }), []);
});

test('Arabic search is blind to diacritics, tatweel and the usual alef / yaa / taa-marbuta spellings', () => {
  assert.equal(normalizeSearch('  شَاوِرْمَا   '), 'شاورما');
  assert.equal(normalizeSearch('ـشاـورمـا'), 'شاورما');
  const item = product('a1', 'c', 0, 'أرز بالخضروات');
  assert.ok(matchesNavigatorSearch(item, 'ارز'));
  assert.ok(matchesNavigatorSearch(item, 'بالخضروات'));
  assert.ok(!matchesNavigatorSearch(item, 'برجر'));
  assert.ok(matchesNavigatorSearch(product('a2', 'c', 0, 'قهوة تركي'), 'قهوه'));
  assert.ok(matchesNavigatorSearch(product('a3', 'c', 0, 'مثلجات'), 'مثلجات'));
});

test('regex-looking and very long input is matched literally and never throws', () => {
  const s = scope();
  assert.deepEqual(filterNavigator(s, { search: '(.*)[', categoryId: 'ALL' }), []);
  assert.deepEqual(filterNavigator(s, { search: 'x'.repeat(5000), categoryId: 'ALL' }), []);
});

test('previous / next walk the product\'s own Category and stop at its ends', () => {
  const s = scope();
  const first = navigatorSiblings(s, 'p1');
  assert.equal(first.previous, null);
  assert.equal(first.next.id, 'p6');
  assert.deepEqual([first.position, first.total, first.category.id], [1, 3, 'c-mains']);
  const middle = navigatorSiblings(s, 'p6');
  assert.deepEqual([middle.previous.id, middle.next.id], ['p1', 'p2']);
  const last = navigatorSiblings(s, 'p2');
  assert.deepEqual([last.previous.id, last.next, last.position], ['p6', null, 3]);
  // Another Category never leaks into the walk.
  assert.deepEqual([navigatorSiblings(s, 'p4').previous, navigatorSiblings(s, 'p4').next.id], [null, 'p3']);
  assert.equal(navigatorSiblings(s, 'missing'), null);
});

test('a Category with one product has neither previous nor next', () => {
  const only = scopeCatalogue({
    categories: [category('c1', 'm', 0, 'Solo')],
    products: [product('s1', 'c1', 0, 'Single')],
    current: product('s1', 'c1', 0, 'Single'),
  });
  const siblings = navigatorSiblings(only, 's1');
  assert.deepEqual([siblings.previous, siblings.next, siblings.total], [null, null, 1]);
});

test('Category counts and the "filters are active" flag', () => {
  const s = scope();
  assert.deepEqual([...categoryProductCounts(s)].sort(), [['c-drinks', 2], ['c-mains', 3]]);
  assert.equal(hasActiveNavigatorFilters({ search: '', categoryId: 'ALL' }), false);
  assert.equal(hasActiveNavigatorFilters({ search: '  ', categoryId: 'ALL' }), false);
  assert.equal(hasActiveNavigatorFilters({ search: 'a', categoryId: 'ALL' }), true);
  assert.equal(hasActiveNavigatorFilters({ search: '', categoryId: 'c-mains' }), true);
});
