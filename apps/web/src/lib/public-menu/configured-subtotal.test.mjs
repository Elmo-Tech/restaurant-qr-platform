import assert from 'node:assert/strict';
import test from 'node:test';
import { configuredSubtotal } from './configured-subtotal.ts';
import { allowedModifierSelection, modifierGroupsForSize } from './effective-modifiers.ts';

const option = (id, priceAdjustment, extra = {}) => ({ id, name: id, priceAdjustment, ...extra });
// The customer's video: a EGP 260 product, one optional group of ten add-ons, maximumSelections = 4.
const videoGroup = {
  id: 'g', name: 'Extras', helperText: null, minimumSelections: 0, maximumSelections: 4,
  options: [
    option('mozzarella', '50.00'), option('kiri', '25.00'), option('oriental', '60.00'), option('sausage', '60.00'),
    option('minced', '80.00'), option('baladi', '80.00'), option('pastrami', '80.00'), option('salami', '80.00'),
    option('crispy', '80.00'), option('chicken', '80.00'),
  ],
};

test('the video case: 260 + 25 + 60 + 60 + 80 is exactly 485 at quantity 1', () => {
  const selected = { g: ['kiri', 'oriental', 'sausage', 'chicken'] };
  assert.equal(configuredSubtotal('260.00', [videoGroup], selected, 1), '485.00');
  assert.equal(configuredSubtotal('260.00', [videoGroup], selected, 2), '970.00');
  assert.equal(configuredSubtotal('260.00', [videoGroup], { g: ['kiri', 'oriental', 'sausage'] }, 1), '405.00');
  assert.equal(configuredSubtotal('260.00', [videoGroup], {}, 1), '260.00');
});

test('sums in exact minor units with no floating point drift', () => {
  const group = { ...videoGroup, options: [option('a', '0.10'), option('b', '0.20'), option('c', '0.05')] };
  assert.equal(configuredSubtotal('0.10', [group], { g: ['a', 'b', 'c'] }, 3), '1.35');
  assert.equal(configuredSubtotal('19.99', [group], { g: ['a'] }, 99), '1988.91');
});

test('uses the chosen size price and size-specific add-on prices, and ignores add-ons the size hides', () => {
  const sized = {
    ...videoGroup,
    options: [
      option('cheese', '20.00', { sizeOverrides: [{ variantId: 'small', enabled: true, priceAdjustment: '10.00' }, { variantId: 'large', enabled: true, priceAdjustment: '40.00' }] }),
      option('mushroom', '30.00', { sizeOverrides: [{ variantId: 'small', enabled: false, priceAdjustment: null }] }),
    ],
  };
  const forSize = (variantId) => modifierGroupsForSize([sized], variantId, true);
  const picks = { g: ['cheese', 'mushroom'] };
  assert.equal(configuredSubtotal('200.00', forSize('small'), picks, 1), '210.00'); // mushroom hidden on Small
  assert.equal(configuredSubtotal('260.00', forSize('medium'), picks, 1), '310.00');
  assert.equal(configuredSubtotal('320.00', forSize('large'), picks, 3), '1170.00');
  // Switching size keeps only still-offered selections, like the sheet does.
  assert.deepEqual(allowedModifierSelection(forSize('small'), picks), { g: ['cheese'] });
});

test('a selected id that no group offers adds nothing', () => {
  assert.equal(configuredSubtotal('100.00', [videoGroup], { g: ['ghost'], other: ['kiri'] }, 1), '100.00');
});
