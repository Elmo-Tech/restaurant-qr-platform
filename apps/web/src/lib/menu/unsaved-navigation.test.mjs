import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorLeavesPage, isPlainPrimaryClick } from './unsaved-navigation.ts';

const HERE = 'https://app.test/staff/restaurants/r1/menu/products/p1?categoryId=c1';
const click = (overrides = {}) => ({ defaultPrevented: false, button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...overrides });

test('only a plain primary click is a navigation the guard must judge', () => {
  assert.equal(isPlainPrimaryClick(click()), true);
  for (const change of [{ defaultPrevented: true }, { button: 1 }, { button: 2 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
    assert.equal(isPlainPrimaryClick(click(change)), false, JSON.stringify(change));
  }
});

test('a link to another page of the app leaves; the same page, a hash, a new tab and a download do not', () => {
  assert.equal(anchorLeavesPage({ href: 'https://app.test/staff/restaurants/r1/menu?menuId=m1' }, HERE), true);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/staff/restaurants/r1/menu/products/p2?categoryId=c1' }, HERE), true);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/staff/restaurants/r1/menu/products/p1?categoryId=c2' }, HERE), true);
  assert.equal(anchorLeavesPage({ href: HERE }, HERE), false);
  assert.equal(anchorLeavesPage({ href: `${HERE}#product-section-sizes` }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/other', target: '_blank' }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/other', target: '_self' }, HERE), true);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/file.pdf', download: 'file.pdf' }, HERE), false);
});

test('another origin leaves; mailto, tel, javascript and malformed URLs do not', () => {
  assert.equal(anchorLeavesPage({ href: 'https://example.com/' }, HERE), true);
  assert.equal(anchorLeavesPage({ href: 'mailto:owner@example.com' }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'tel:+201001234567' }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'javascript:void(0)' }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'not a url' }, HERE), false);
  assert.equal(anchorLeavesPage({ href: 'https://app.test/x' }, 'garbage'), false);
});
