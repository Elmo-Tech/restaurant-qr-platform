import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FORM, toFormState, toDiscountInput, sameDecimal, planProductWrite, hasProductChanges,
  discountNeedsValidation, shouldWriteAvailability, reconcileAfterSave, sizePriceConfirmedDuring,
} from './product-form-diff.ts';

const product = (overrides = {}) => ({
  id: 'p1', publicId: 'pub1', categoryId: 'cat-a', status: 'ACTIVE', availability: 'AVAILABLE', basePrice: '95.50',
  primaryImageAssetPath: null, displayOrder: 2, allowCustomerNotes: false, featured: false, discount: null,
  translation: { locale: 'en', name: 'Spicy Burger', description: 'Crispy chicken' },
  ...overrides,
});
const withDiscount = (overrides = {}) => ({
  enabled: true, type: 'PERCENTAGE', value: '10.00', startsOn: null, endsOn: null, state: 'ACTIVE', discountedPrice: '85.95', ...overrides,
});
const base = () => toFormState(product());

test('an untouched form is not a change and writes nothing', () => {
  const plan = planProductWrite(base(), base());
  assert.deepEqual(plan.patch, {});
  assert.deepEqual(plan.fields, []);
  assert.equal(plan.availability, null);
  assert.equal(hasProductChanges(base(), base()), false);
});

test('only the changed field is written', () => {
  const cases = [
    [{ name: 'Nashville Burger' }, { name: 'Nashville Burger' }, ['name']],
    [{ description: 'Hot chicken' }, { description: 'Hot chicken' }, ['description']],
    [{ categoryId: 'cat-b' }, { categoryId: 'cat-b' }, ['categoryId']],
    [{ status: 'INACTIVE' }, { status: 'INACTIVE' }, ['status']],
    [{ basePrice: '99.90' }, { basePrice: '99.90' }, ['basePrice']],
    [{ displayOrder: '5' }, { displayOrder: 5 }, ['displayOrder']],
    [{ allowCustomerNotes: true }, { allowCustomerNotes: true }, ['allowCustomerNotes']],
    [{ featured: true }, { featured: true }, ['featured']],
  ];
  for (const [change, patch, fields] of cases) {
    const plan = planProductWrite(base(), { ...base(), ...change });
    assert.deepEqual(plan.patch, patch, JSON.stringify(change));
    assert.deepEqual(plan.fields, fields);
    assert.equal(plan.availability, null);
  }
});

test('several changes are all written, nothing else', () => {
  const plan = planProductWrite(base(), { ...base(), name: 'X', featured: true, basePrice: '10' });
  assert.deepEqual(plan.fields, ['name', 'basePrice', 'featured']);
  assert.deepEqual(plan.patch, { name: 'X', basePrice: '10', featured: true });
});

test('money keeps the exact string the user typed, and an equal amount is not a change', () => {
  assert.equal(planProductWrite(base(), { ...base(), basePrice: '99.9' }).patch.basePrice, '99.9');
  assert.equal(sameDecimal('95.5', '95.50'), true);
  assert.equal(sameDecimal('95.50', '95.5'), true);
  assert.equal(sameDecimal('0', '0.00'), true);
  assert.equal(sameDecimal(' 95.50 ', '95.50'), true);
  assert.equal(sameDecimal('95.51', '95.50'), false);
  // 17+ significant digits would be rounded by a float: the BigInt comparison tells them apart.
  assert.equal(sameDecimal('123456789012.34', '123456789012.35'), false);
  assert.equal(sameDecimal('123456789012.34', '123456789012.34'), true);
  // The classic float trap.
  assert.equal(sameDecimal('0.10', '0.1'), true);
  assert.equal(sameDecimal('0.30', '0.3'), true);
  // Not a plain decimal: never treated as "unchanged" by accident.
  assert.equal(sameDecimal('abc', '95.50'), false);
  assert.equal(sameDecimal('12.345', '12.34'), false);
  assert.equal(sameDecimal('', '0.00'), false);
  assert.equal(planProductWrite(base(), { ...base(), basePrice: '95.5' }).fields.length, 0);
  assert.equal(planProductWrite(base(), { ...base(), basePrice: 'abc' }).fields[0], 'basePrice');
});

test('whitespace-only edits of text are not changes; clearing a description is', () => {
  assert.equal(hasProductChanges(base(), { ...base(), name: '  Spicy Burger  ' }), false);
  assert.equal(hasProductChanges(base(), { ...base(), description: ' Crispy chicken ' }), false);
  const cleared = planProductWrite(base(), { ...base(), description: '' });
  assert.deepEqual(cleared.patch, { description: null });
  const noDescription = toFormState(product({ translation: { locale: 'en', name: 'Spicy Burger', description: null } }));
  assert.equal(hasProductChanges(noDescription, { ...noDescription, description: '   ' }), false);
  assert.deepEqual(planProductWrite(noDescription, { ...noDescription, description: 'New' }).patch, { description: 'New' });
});

test('availability is never part of the generic write and is reported only when the user changed it', () => {
  const plan = planProductWrite(base(), { ...base(), availability: 'SOLD_OUT' });
  assert.deepEqual(plan.patch, {});
  assert.deepEqual(plan.fields, []);
  assert.equal(plan.availability, 'SOLD_OUT');
  assert.equal(hasProductChanges(base(), { ...base(), availability: 'SOLD_OUT' }), true);
  assert.equal(planProductWrite(base(), { ...base(), name: 'X' }).availability, null);
});

test('discount: adding, editing, normalising, disabling and removing', () => {
  const none = base();
  const added = { ...none, discountMode: 'PERCENTAGE', discountValue: '15' };
  assert.deepEqual(planProductWrite(none, added).patch, { discount: { enabled: true, type: 'PERCENTAGE', value: '15', startsOn: null, endsOn: null } });

  const has = toFormState(product({ discount: withDiscount() }));
  assert.equal(hasProductChanges(has, { ...has }), false);
  // 10 and 10.00 are the same percentage.
  assert.equal(hasProductChanges(has, { ...has, discountValue: '10' }), false);
  assert.deepEqual(planProductWrite(has, { ...has, discountValue: '12.5' }).fields, ['discount']);
  assert.deepEqual(planProductWrite(has, { ...has, discountEnabled: false }).fields, ['discount']);
  assert.deepEqual(planProductWrite(has, { ...has, discountEndsOn: '2030-01-01' }).patch.discount.endsOn, '2030-01-01');
  assert.deepEqual(planProductWrite(has, { ...has, discountMode: 'FIXED_AMOUNT' }).patch.discount.type, 'FIXED_AMOUNT');
  // Removal is an explicit null.
  assert.deepEqual(planProductWrite(has, { ...has, discountMode: 'NONE' }).patch, { discount: null });

  // Leftover discount inputs do not count while the mode is NONE.
  assert.equal(hasProductChanges(none, { ...none, discountValue: '5', discountEndsOn: '2030-01-01', discountEnabled: false }), false);
  assert.equal(toDiscountInput(none), null);
});

test('the discount is validated only when it or the price it depends on is part of the write', () => {
  const has = toFormState(product({ discount: withDiscount() }));
  const priceChange = { ...has, basePrice: '50' };
  assert.equal(discountNeedsValidation(planProductWrite(has, priceChange), priceChange), true);
  const discountChange = { ...has, discountValue: '20' };
  assert.equal(discountNeedsValidation(planProductWrite(has, discountChange), discountChange), true);
  const unrelated = { ...has, name: 'X' };
  assert.equal(discountNeedsValidation(planProductWrite(has, unrelated), unrelated), false);
  const none = { ...base(), basePrice: '50' };
  assert.equal(discountNeedsValidation(planProductWrite(base(), none), none), false);
});

test('shouldWriteAvailability: only an explicit change, and never when the server already holds it', () => {
  const sellOut = planProductWrite(base(), { ...base(), availability: 'SOLD_OUT' });
  assert.equal(shouldWriteAvailability(sellOut, null), 'SOLD_OUT');
  assert.equal(shouldWriteAvailability(sellOut, 'AVAILABLE'), 'SOLD_OUT');
  assert.equal(shouldWriteAvailability(sellOut, 'SOLD_OUT'), null);
  const untouched = planProductWrite(base(), { ...base(), name: 'X' });
  assert.equal(shouldWriteAvailability(untouched, 'SOLD_OUT'), null);
  assert.equal(shouldWriteAvailability(untouched, 'AVAILABLE'), null);
  assert.equal(shouldWriteAvailability(untouched, null), null);
});

test('a concurrent sold-out toggle is adopted, never reverted, when an unrelated field is saved', () => {
  // The editor loaded AVAILABLE; meanwhile somebody sold the product out. The user edits only the price.
  const loaded = base();
  const form = { ...loaded, basePrice: '99.90' };
  const plan = planProductWrite(loaded, form);
  const updated = product({ basePrice: '99.90', availability: 'SOLD_OUT' }); // the generic write's response
  assert.equal(shouldWriteAvailability(plan, updated.availability), null);

  const result = reconcileAfterSave(loaded, form, { updated, availability: { requested: null, written: null, failed: false } });
  assert.equal(result.baseline.availability, 'SOLD_OUT');
  assert.equal(result.form.availability, 'SOLD_OUT');
  assert.equal(result.baseline.basePrice, '99.90');
  assert.equal(result.availabilityChangedElsewhere, true);
  assert.equal(hasProductChanges(result.baseline, result.form), false);
});

test('an availability the user explicitly changed is written even if it was changed elsewhere too', () => {
  const loaded = base();
  const form = { ...loaded, availability: 'SOLD_OUT' };
  const plan = planProductWrite(loaded, form);
  // No generic write: the server's value is unknown, so the explicit choice is written.
  assert.equal(shouldWriteAvailability(plan, null), 'SOLD_OUT');
  const result = reconcileAfterSave(loaded, form, { updated: null, availability: { requested: 'SOLD_OUT', written: 'SOLD_OUT', failed: false } });
  assert.equal(result.baseline.availability, 'SOLD_OUT');
  assert.equal(result.form.availability, 'SOLD_OUT');
  assert.equal(result.availabilityChangedElsewhere, false);
  assert.equal(hasProductChanges(result.baseline, result.form), false);
});

test('partial success: confirmed fields become the baseline, the failed availability stays pending', () => {
  const loaded = base();
  const form = { ...loaded, basePrice: '99.9', availability: 'SOLD_OUT' };
  // The server normalised the price it saved.
  const updated = product({ basePrice: '99.90' });
  const result = reconcileAfterSave(loaded, form, { updated, availability: { requested: 'SOLD_OUT', written: null, failed: true } });
  assert.equal(result.baseline.basePrice, '99.90');
  assert.equal(result.baseline.availability, 'AVAILABLE');
  assert.equal(result.form.basePrice, '99.90');
  assert.equal(result.form.availability, 'SOLD_OUT');
  // Still dirty, and only because of the availability.
  const plan = planProductWrite(result.baseline, result.form);
  assert.deepEqual(plan.fields, []);
  assert.equal(plan.availability, 'SOLD_OUT');
  assert.equal(hasProductChanges(result.baseline, result.form), true);
});

test('a failed availability-only save changes nothing', () => {
  const loaded = base();
  const form = { ...loaded, availability: 'SOLD_OUT' };
  const result = reconcileAfterSave(loaded, form, { updated: null, availability: { requested: 'SOLD_OUT', written: null, failed: true } });
  assert.deepEqual(result.baseline, loaded);
  assert.equal(result.form.availability, 'SOLD_OUT');
  assert.equal(hasProductChanges(result.baseline, result.form), true);
});

test('after a full success the form equals the server snapshot and is clean', () => {
  const loaded = base();
  const form = { ...loaded, name: 'Nashville', featured: true };
  const updated = product({ featured: true, translation: { locale: 'en', name: 'Nashville', description: 'Crispy chicken' } });
  const result = reconcileAfterSave(loaded, form, { updated, availability: { requested: null, written: null, failed: false } });
  assert.deepEqual(result.form, result.baseline);
  assert.equal(hasProductChanges(result.baseline, result.form), false);
  assert.equal(result.availabilityChangedElsewhere, false);
});

test('the form of a new product starts clean against its own initial snapshot', () => {
  const initial = { ...EMPTY_FORM, categoryId: 'cat-a', displayOrder: '4' };
  assert.equal(hasProductChanges(initial, { ...initial }), false);
  assert.equal(hasProductChanges(initial, { ...initial, name: 'X' }), true);
});

test('a size price confirmed during the save wins; an unchanged snapshot never overrides a fresh answer', () => {
  assert.equal(sizePriceConfirmedDuring('40.00', '35.00'), '35.00'); // a newer local size confirmation
  assert.equal(sizePriceConfirmedDuring('40.00', '40.00'), null); // nothing newer: the answers stand
  assert.equal(sizePriceConfirmedDuring(null, '35.00'), '35.00'); // sizes first confirmed during the save
  assert.equal(sizePriceConfirmedDuring('40.00', null), null); // no active sizes: the Product's own price
  assert.equal(sizePriceConfirmedDuring(null, null), null);
});

test('the size price is compared as an exact decimal and returned exactly as the sizes confirmed it', () => {
  assert.equal(sizePriceConfirmedDuring('40', '40.00'), null); // same amount, different spelling: not newer
  assert.equal(sizePriceConfirmedDuring('0.10', '0.1'), null);
  assert.equal(sizePriceConfirmedDuring('1234567890.12', '1234567890.13'), '1234567890.13'); // beyond float precision
  assert.equal(sizePriceConfirmedDuring('40.00', '35.5'), '35.5'); // never reformatted
});
