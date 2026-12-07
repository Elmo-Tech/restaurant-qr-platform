import test from 'node:test';
import assert from 'node:assert/strict';
import { hasStickyMobileActions, resolveHelpPage } from './page-context.ts';

const base = '/staff/restaurants/r1';
const page = (path) => resolveHelpPage(`${base}${path}`, base);

test('each Staff page maps to the categories it is about', () => {
  assert.deepEqual(page('/menu').topics, ['menu', 'products']);
  assert.deepEqual(page('/menu/products/new').topics, ['products', 'menu']);
  assert.deepEqual(page('/menu/products/abc').topics, ['products', 'menu']);
  assert.deepEqual(page('/settings/branches').topics, ['branches', 'whatsapp']);
  assert.deepEqual(page('/settings/ordering').topics, ['whatsapp', 'orders']);
  assert.deepEqual(page('/settings/guest-qr').topics, ['qr', 'design']);
  assert.deepEqual(page('/settings/design').topics, ['design']);
  assert.deepEqual(page('/subscription').topics, ['subscription']);
  assert.deepEqual(page('/orders').topics, ['orders', 'whatsapp']);
  assert.deepEqual(page('/tables').topics, ['qr', 'orders']);
});

test('the workspace root is the Dashboard; unknown or foreign paths have no topics', () => {
  assert.equal(resolveHelpPage(base, base).labelKey, 'nav.dashboard');
  assert.equal(resolveHelpPage(`${base}/`, base).labelKey, 'nav.dashboard');
  assert.deepEqual(page('/something-new').topics, []);
  assert.deepEqual(resolveHelpPage('/staff/restaurants/other/orders', base).topics, []);
  assert.deepEqual(resolveHelpPage('/login', base).topics, []);
});

test('a prefix is not a match (/menus is not /menu, /ordersX is not /orders)', () => {
  assert.equal(page('/menus').labelKey, null);
  assert.equal(page('/ordersX').labelKey, null);
  assert.equal(page('/subscription/extra').labelKey, null, 'subscription matches exactly');
});

test('sticky action pages get the header entry on phones', () => {
  assert.equal(hasStickyMobileActions(`${base}/menu/import`, base), true);
  assert.equal(hasStickyMobileActions(`${base}/menu/products/new`, base), true);
  assert.equal(hasStickyMobileActions(`${base}/menu/products/abc`, base), true);
  assert.equal(hasStickyMobileActions(`${base}/kitchen`, base), true);
  assert.equal(hasStickyMobileActions(`${base}/menu`, base), false);
  assert.equal(hasStickyMobileActions(`${base}/orders`, base), false);
  assert.equal(hasStickyMobileActions(base, base), false);
});
