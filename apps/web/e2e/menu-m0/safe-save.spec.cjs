/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-1 (safe editor save and unsaved-change guard) browser regressions, on the menu-m0 harness:
 *   - a concurrent sold-out toggle is never reverted by saving an unrelated field (the defect 6A-0 left unpinned);
 *   - PATCH carries only genuinely changed fields, availability goes only through its endpoint and only when the
 *     user changed it, and no-op writes are not sent;
 *   - the dirty indicator tells the truth through every transition; failed and partial saves keep unsaved edits;
 *   - duplicate submissions and late responses are harmless;
 *   - unload and in-app links are guarded while work is unsaved, never when it is not.
 * The stub is not Backend evidence. This narrows the overwrite window; it is NOT optimistic concurrency (Phase 6B):
 * two people editing the SAME field still last-write-wins.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const generalPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/products\/[^/]+$/.test(call.path));
const availabilityPatches = (stub) => stub.writes().filter((call) => /\/availability$/.test(call.path));
const price = (page) => page.locator('#product-basePrice');
const nameInput = (page) => page.locator('#product-name');
const toggle = (page, key, locale = 'en') => page.getByRole('switch', { name: msg(locale, key) });
const availableSwitch = (page, locale) => toggle(page, 'product.switch.available', locale);
const saveState = (page) => page.getByTestId('product-save-state');
const unsavedHeader = (page, locale = 'en') => saveState(page).getByText(msg(locale, 'product.unsaved.header'), { exact: true });
const savedNotice = (page, locale = 'en') => page.getByRole('status').filter({ hasText: msg(locale, 'product.saved') });
const noChanges = (page) => page.getByRole('status').filter({ hasText: msg('en', 'product.noChanges') });
const back = (page, locale = 'en') => page.getByRole('link', { name: msg(locale, 'product.backToMenu') });
const save = (page) => h.saveButton(page);
const langTab = (page, label) => page.getByRole('group', { name: msg('en', 'menu.content.languageLabel') }).getByRole('button', { name: new RegExp(label) });

/** Answers every confirm / beforeunload dialog and records the messages. */
function answerDialogs(page, accept) {
  const messages = [];
  page.on('dialog', (dialog) => { messages.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
  return messages;
}
const beforeUnloadPrevented = (page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

test.describe('concurrent availability is never reverted', () => {
  test('a sold-out toggle made elsewhere after the editor loaded survives saving an unrelated field, and the editor shows it', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'true');
    stub.moveExternally(pid(2), { availability: 'SOLD_OUT' }); // another user, in the list, after this editor loaded

    await price(page).fill('99.90');
    await save(page).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved\. Availability is currently "Sold out"/ })).toBeVisible();

    expect(generalPatches(stub)).toHaveLength(1);
    expect(generalPatches(stub)[0].body).toEqual({ basePrice: '99.90' });
    expect(availabilityPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2))).toMatchObject({ price: '99.90', availability: 'SOLD_OUT' });
    // The form now tells the truth about the product, and nothing is pending.
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('the same in the other direction: an item made available elsewhere is not put back to sold out', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(4)); // Double Smash, loaded as SOLD_OUT
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'false');
    stub.moveExternally(pid(4), { availability: 'AVAILABLE' });
    await nameInput(page).fill('Double Smash XL');
    await save(page).click();
    await expect(page.getByRole('status').filter({ hasText: /Availability is currently "Available"/ })).toBeVisible();
    expect(availabilityPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(4))).toMatchObject({ name: 'Double Smash XL', availability: 'AVAILABLE' });
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });

  test('an unrelated save with nothing concurrent sends no availability request and no availability notice', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await price(page).fill('101.00');
    await save(page).click();
    await expect(savedNotice(page)).toHaveText(msg('en', 'product.saved'));
    expect(availabilityPatches(stub)).toHaveLength(0);
    expect(generalPatches(stub)[0].body).toEqual({ basePrice: '101.00' });
  });

  test('an availability the user explicitly changes is written once, through its endpoint, after the generic write', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await price(page).fill('101.00');
    await availableSwitch(page).click();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ basePrice: '101.00' }]);
    expect(availabilityPatches(stub).map((call) => call.body)).toEqual([{ availability: 'SOLD_OUT' }]);
    const order = stub.writes().map((call) => (/\/availability$/.test(call.path) ? 'availability' : 'general'));
    expect(order).toEqual(['general', 'availability']);
    expect(h.saved(pid(2))).toMatchObject({ price: '101.00', availability: 'SOLD_OUT' });
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('asking for the availability the server already holds is not written again', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.moveExternally(pid(2), { availability: 'SOLD_OUT' }); // someone else already sold it out
    await price(page).fill('101.00');
    await availableSwitch(page).click(); // the user also wants SOLD_OUT
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(availabilityPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2)).availability).toBe('SOLD_OUT');
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('changing only availability sends no generic write; changing only other fields sends no availability write', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await availableSwitch(page).click();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(0);
    expect(availabilityPatches(stub)).toHaveLength(1);
    await toggle(page, 'menu.badge.featured').click();
    await save(page).click();
    await expect.poll(() => generalPatches(stub).length).toBe(1);
    expect(generalPatches(stub)[0].body).toEqual({ featured: true });
    expect(availabilityPatches(stub)).toHaveLength(1);
  });

  test('exact decimal strings: the typed price is sent as typed and an equal amount is not a change', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2)); // 95.50
    await price(page).fill('95.5');
    await expect(unsavedHeader(page)).toHaveCount(0); // 95.5 is the same amount as 95.50
    await save(page).click();
    await expect(noChanges(page)).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
    await price(page).fill('1234567890.12'); // beyond float precision at 17 digits is irrelevant here; it must stay a string
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)[0].body).toEqual({ basePrice: '1234567890.12' });
    expect(h.saved(pid(2)).price).toBe('1234567890.12');
  });
});

test.describe('dirty indicator', () => {
  test('a freshly loaded product is clean, and Save says so instead of writing', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await expect(saveState(page)).toHaveText('');
    await save(page).click();
    await expect(noChanges(page)).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
    await expect(h.alerts(page)).toHaveCount(0);
  });

  test('every header field turns dirty on a genuine change and clean when it is changed back', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    const steps = [
      ['name', async () => nameInput(page).fill('Other name'), async () => nameInput(page).fill('Spicy Chicken Burger')],
      ['description', async () => page.locator('#product-description').fill('Other'), async () => page.locator('#product-description').fill('Crispy chicken, chili mayo')],
      ['price', async () => price(page).fill('99.00'), async () => price(page).fill('95.50')],
      ['category', async () => page.locator('#product-category').selectOption(ID.catDrinks), async () => page.locator('#product-category').selectOption(ID.catBurgers)],
      ['shown on the menu', async () => toggle(page, 'product.switch.active').click(), async () => toggle(page, 'product.switch.active').click()],
      ['available', async () => availableSwitch(page).click(), async () => availableSwitch(page).click()],
      ['featured', async () => toggle(page, 'menu.badge.featured').click(), async () => toggle(page, 'menu.badge.featured').click()],
      ['notes', async () => toggle(page, 'product.allowNotes').click(), async () => toggle(page, 'product.allowNotes').click()],
      ['discount', async () => { await page.locator('#product-discount-type').selectOption('PERCENTAGE'); await page.locator('#product-discount-value').fill('10'); }, async () => page.locator('#product-discount-type').selectOption('NONE')],
    ];
    for (const [label, change, revert] of steps) {
      await change();
      await expect(unsavedHeader(page), `${label} is dirty`).toBeVisible();
      await revert();
      await expect(unsavedHeader(page), `${label} is clean again`).toHaveCount(0);
    }
  });

  test('whitespace-only edits are not unsaved changes', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await nameInput(page).fill('  Spicy Chicken Burger  ');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('after a successful save the new values are the clean state, and the next edit is measured against them', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await price(page).fill('99.00');
    await expect(unsavedHeader(page)).toBeVisible();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(unsavedHeader(page)).toHaveCount(0);
    await price(page).fill('95.50'); // the OLD value is now a change
    await expect(unsavedHeader(page)).toBeVisible();
    await price(page).fill('99.00'); // the saved value is clean
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('the price derived from sizes is not an unsaved change, before or after a size is edited', async ({ page, context }) => {
    await h.openEditor(page, context, pid(7));
    await expect(unsavedHeader(page)).toHaveCount(0);
    const sizePrice = page.locator('[id^="variant-price-"]').first();
    await sizePrice.fill('60.00');
    await sizePrice.blur();
    await expect(page.locator('#product-size-price')).toContainText('55.00 EGP');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('a language draft typed but not saved, and an unsaved suggestion, are named; saving each clears it', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await langTab(page, 'العربية').click();
    await page.locator('#product-translation-name-ar').fill('برجر حار');
    await expect(saveState(page)).toContainText(msg('en', 'product.unsaved.in', { sections: msg('en', 'menu.form.contentLanguages') }));
    await expect(unsavedHeader(page)).toHaveCount(0); // header fields are clean: the two scopes are not mixed up
    await page.getByRole('combobox', { name: msg('en', 'suggestions.product.add') }).selectOption({ index: 1 });
    await expect(saveState(page)).toContainText(`${msg('en', 'menu.form.contentLanguages')} · ${msg('en', 'suggestions.product.title')}`);

    await page.getByRole('button', { name: msg('en', 'menu.tr.save') }).click();
    await expect(saveState(page)).not.toContainText(msg('en', 'menu.form.contentLanguages'));
    await expect(saveState(page)).toContainText(msg('en', 'suggestions.product.title'));
    await page.getByRole('button', { name: msg('en', 'suggestions.product.save') }).click();
    await expect(saveState(page)).toHaveText('');
    expect(stub.product(pid(2)).translations.ar.name).toBe('برجر حار');
    expect(stub.state.suggestionsByProduct[pid(2)]).toHaveLength(1);
    expect(generalPatches(stub)).toHaveLength(0); // those sections never touched the product write
  });

  test('a new product is clean until something is entered', async ({ page, context }) => {
    await h.openNew(page, context);
    await expect(saveState(page)).toHaveText('');
    await nameInput(page).fill('BBQ');
    await expect(unsavedHeader(page)).toBeVisible();
    await nameInput(page).fill('');
    await expect(unsavedHeader(page)).toHaveCount(0);
    await page.locator('#variant-new-name').fill('Large');
    await page.locator('#variant-new-price').fill('70.00');
    await page.getByRole('button', { name: msg('en', 'variants.add'), exact: true }).click();
    await expect(unsavedHeader(page)).toBeVisible(); // a size draft is unsaved work
  });
});

test.describe('failed and partial saves keep unsaved work', () => {
  test('a failed generic write keeps every edit and stays dirty; the retry sends the same changes', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('88.00');
    await nameInput(page).fill('Renamed');
    await availableSwitch(page).click();
    await save(page).click();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(price(page)).toHaveValue('88.00');
    await expect(nameInput(page)).toHaveValue('Renamed');
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(unsavedHeader(page)).toBeVisible();
    expect(availabilityPatches(stub)).toHaveLength(0); // nothing was confirmed, so the dependent write was not attempted
    expect(h.saved(pid(2))).toMatchObject({ price: '95.50', name: 'Spicy Chicken Burger', availability: 'AVAILABLE' });

    stub.clearRules();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub).at(-1).body).toEqual({ name: 'Renamed', basePrice: '88.00' });
    expect(h.saved(pid(2))).toMatchObject({ price: '88.00', name: 'Renamed', availability: 'SOLD_OUT' });
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('partial success: the confirmed fields are adopted, the failed availability stays pending, and the retry writes only that', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/availability$/);
    await price(page).fill('88.00');
    await availableSwitch(page).click();
    await save(page).click();

    await expect(page.getByRole('status').filter({ hasText: 'Product saved, but updating availability failed' })).toBeVisible();
    expect(h.saved(pid(2))).toMatchObject({ price: '88.00', availability: 'AVAILABLE' });
    await expect(price(page)).toHaveValue('88.00');
    // The user's pending choice is still in the form, and the editor still says there is something unsaved.
    await expect(availableSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expect(unsavedHeader(page)).toBeVisible();

    stub.clearRules();
    const generalBefore = generalPatches(stub).length;
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(generalBefore); // the price was already confirmed: not sent again
    expect(availabilityPatches(stub).at(-1).body).toEqual({ availability: 'SOLD_OUT' });
    expect(h.saved(pid(2)).availability).toBe('SOLD_OUT');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('an edit made after a failed save is kept with the earlier ones', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.fail('PATCH', /\/products\/[^/]+$/, { status: 409, code: 'CONFLICT', message: 'Conflict' });
    await price(page).fill('88.00');
    await save(page).click();
    await expect(h.alerts(page).filter({ hasText: 'Conflict' })).toBeVisible();
    await toggle(page, 'menu.badge.featured').click();
    stub.clearRules();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub).at(-1).body).toEqual({ basePrice: '88.00', featured: true });
  });

  test('a product that disappeared keeps the form (nothing is lost) and says so', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    stub.state.products.splice(stub.state.products.findIndex((row) => row.id === pid(2)), 1);
    await price(page).fill('88.00');
    await save(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.gone') })).toBeVisible();
    await expect(price(page)).toHaveValue('88.00');
    await expect(unsavedHeader(page)).toBeVisible();
  });

  test('a rejected discount stays in the form and nothing is sent for the untouched fields', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await page.locator('#product-discount-type').selectOption('PERCENTAGE');
    await page.locator('#product-discount-value').fill('150');
    await save(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'product.discount.error.percentageRange') })).toBeVisible();
    expect(stub.writes()).toHaveLength(0);
    await expect(unsavedHeader(page)).toBeVisible();
  });

  test('an untouched legacy discount does not block saving an unrelated field', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(6), { before: (s) => { Object.assign(s.product(pid(6)).discount, { type: 'FIXED_AMOUNT', value: '99.00' }); } });
    await toggle(page, 'menu.badge.featured').click();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)[0].body).toEqual({ featured: true });
  });
});

test.describe('duplicate submissions and late responses', () => {
  test('two submits in the same tick send one request', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    const parked = stub.hold('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('77.00');
    await page.evaluate(() => { const form = document.querySelector('form'); form.requestSubmit(); form.requestSubmit(); });
    parked.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(1);
  });

  test('a double click sends one request', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    const parked = stub.hold('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('77.00');
    await save(page).dblclick();
    parked.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(1);
  });

  test('Enter pressed twice in a field sends one request', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    const parked = stub.hold('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('77.00');
    await price(page).focus();
    await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter')]);
    parked.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(1);
  });

  test('a second save after the first finished sends only what changed since', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    await price(page).fill('77.00');
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await toggle(page, 'menu.badge.featured').click();
    await save(page).click();
    await expect.poll(() => generalPatches(stub).length).toBe(2);
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ basePrice: '77.00' }, { featured: true }]);
  });

  test('leaving while an edit save is in flight: the late response changes nothing on the page the user went to', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2));
    const dialogs = answerDialogs(page, true);
    const parked = stub.hold('PATCH', /\/products\/[^/]+$/);
    await price(page).fill('77.00');
    await save(page).click();
    await expect(page.getByRole('button', { name: msg('en', 'common.saving') })).toBeDisabled();
    await back(page).click();
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    expect(dialogs).toEqual([msg('en', 'product.leaveConfirm')]); // an in-flight save is something to confirm leaving
    parked.release();
    await expect.poll(() => h.saved(pid(2)).price).toBe('77.00'); // the write itself is honest: it did happen
    await page.waitForTimeout(500);
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    // (Scoped to the page content: Next's route announcer is an always-present role=alert carrying the page title.)
    await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
  });

  test('leaving while a create is in flight does not pull the user back to the new product', async ({ page, context }) => {
    const stub = await h.openNew(page, context);
    const dialogs = answerDialogs(page, true);
    const parked = stub.hold('POST', /\/products$/);
    await nameInput(page).fill('BBQ Burger');
    await h.createButton(page).click();
    await expect(page.getByRole('button', { name: msg('en', 'common.saving') })).toBeDisabled();
    await back(page).click();
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    expect(dialogs).toHaveLength(1);
    parked.release();
    await expect.poll(() => stub.state.products.length).toBe(9); // the product was created: that is what the user asked for
    await page.waitForTimeout(600);
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    await expect(page).not.toHaveURL(/products\//);
  });
});

test.describe('unsaved-navigation guard', () => {
  test('nothing unsaved: links and unload are never interrupted', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    const dialogs = answerDialogs(page, false);
    expect(await beforeUnloadPrevented(page)).toBe(false);
    await back(page).click();
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    expect(dialogs).toHaveLength(0);
  });

  test('unsaved edits: declining keeps the page and every edit; accepting leaves', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await price(page).fill('88.00');
    await nameInput(page).fill('Renamed');
    let dialogs = answerDialogs(page, false);
    await back(page).click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toBe(msg('en', 'product.leaveConfirm'));
    await expect(page).toHaveURL(new RegExp(`/menu/products/${pid(2)}`));
    await expect(price(page)).toHaveValue('88.00');
    await expect(nameInput(page)).toHaveValue('Renamed');
    await expect(unsavedHeader(page)).toBeVisible();

    page.removeAllListeners('dialog');
    dialogs = answerDialogs(page, true);
    await back(page).click();
    await expect(page).toHaveURL(/\/menu(\?|$)/);
    expect(dialogs).toHaveLength(1);
  });

  test('the Staff sidebar and breadcrumb links are guarded too, not only the Back link', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await price(page).fill('88.00');
    const dialogs = answerDialogs(page, false);
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').first().click();
    await page.getByRole('link', { name: 'Dashboard', exact: true }).first().click();
    await expect.poll(() => dialogs.length).toBe(2);
    await expect(page).toHaveURL(new RegExp(`/menu/products/${pid(2)}`));
  });

  test('a same-page hash link is not interrupted', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await price(page).fill('88.00');
    const dialogs = answerDialogs(page, false);
    await page.evaluate(() => { const a = document.createElement('a'); a.id = 'hash-link'; a.href = '#product-section-sizes'; a.textContent = 'hash'; document.body.append(a); });
    await page.locator('#hash-link').click();
    await page.waitForTimeout(200);
    expect(dialogs).toHaveLength(0);
    await expect(price(page)).toHaveValue('88.00');
  });

  test('unload is guarded exactly while something is unsaved', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    expect(await beforeUnloadPrevented(page)).toBe(false);
    await price(page).fill('88.00');
    expect(await beforeUnloadPrevented(page)).toBe(true);
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(await beforeUnloadPrevented(page)).toBe(false);
    await availableSwitch(page).click();
    expect(await beforeUnloadPrevented(page)).toBe(true);
    await availableSwitch(page).click();
    expect(await beforeUnloadPrevented(page)).toBe(false);
  });

  test('an unsaved language draft or suggestion is guarded; saving it releases the guard', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await langTab(page, 'العربية').click();
    await page.locator('#product-translation-name-ar').fill('برجر حار');
    expect(await beforeUnloadPrevented(page)).toBe(true);
    const dialogs = answerDialogs(page, false);
    await back(page).click();
    await expect.poll(() => dialogs.length).toBe(1);
    await page.getByRole('button', { name: msg('en', 'menu.tr.save') }).click();
    await expect(saveState(page)).toHaveText('');
    expect(await beforeUnloadPrevented(page)).toBe(false);
  });

  test('a new product with typed input is guarded; a clean form and a finished create are not', async ({ page, context }) => {
    await h.openNew(page, context);
    expect(await beforeUnloadPrevented(page)).toBe(false);
    await nameInput(page).fill('BBQ Burger');
    expect(await beforeUnloadPrevented(page)).toBe(true);
    const dialogs = answerDialogs(page, false);
    await back(page).click();
    await expect.poll(() => dialogs.length).toBe(1);
    await expect(nameInput(page)).toHaveValue('BBQ Burger');
    await h.createButton(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'product.createdNotice') })).toBeVisible();
    expect(dialogs).toHaveLength(1); // the redirect after a successful create is not a "leave"
    expect(await beforeUnloadPrevented(page)).toBe(false);
  });

  test('the confirm text is Arabic for an Arabic Staff UI', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2), { locale: 'ar' });
    await price(page).fill('88.00');
    const dialogs = answerDialogs(page, false);
    await back(page, 'ar').click();
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0]).toBe(msg('ar', 'product.leaveConfirm'));
  });
});

test.describe('how each part is saved is stated', () => {
  const KINDS = ['immediate', 'header', 'header', 'immediate', 'header', 'immediate', 'own'];

  test('edit mode labels every part in page order, and the languages note follows the tab', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    const notes = page.locator('[data-save-mode]');
    await expect(notes).toHaveCount(KINDS.length);
    expect(await notes.evaluateAll((els) => els.map((el) => el.getAttribute('data-save-mode')))).toEqual(KINDS);
    expect(await notes.allInnerTexts()).toEqual(KINDS.map((kind) => msg('en', `product.saveMode.${kind}`)));
    await langTab(page, 'العربية').click();
    await expect(page.locator('[data-save-mode]').nth(1)).toHaveAttribute('data-save-mode', 'own');
  });

  test('create mode has nothing to distinguish: everything is created together', async ({ page, context }) => {
    await h.openNew(page, context);
    await expect(page.locator('[data-save-mode]')).toHaveCount(0);
  });

  test('the labels are Arabic in an Arabic Staff UI', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2), { locale: 'ar' });
    expect(await page.locator('[data-save-mode]').allInnerTexts()).toEqual(KINDS.map((kind) => msg('ar', `product.saveMode.${kind}`)));
  });
});

test.describe('Smart Image Matching is preserved in the edit save', () => {
  const candidate = { imageId: 'img-1', expectedRevision: 3, assetPath: '/media/library-1.png' };

  test('a staged suggestion is unsaved work, is applied by Save with the current image path, and needs no product write', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await expect(unsavedHeader(page)).toBeVisible();
    expect(stub.writes().filter((call) => !/food-image-suggestions$/.test(call.path))).toHaveLength(0);
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    const assign = stub.writes().find((call) => call.method === 'PUT' && /food-image-suggestions\/PRODUCT\//.test(call.path));
    expect(assign.body).toEqual({ imageId: 'img-1', expectedRevision: 3, contextKey: 'ctx-1', expectedCurrentImageAssetPath: null });
    expect(generalPatches(stub)).toHaveLength(0);
    expect(h.saved(pid(2))).toBeTruthy();
    expect(stub.product(pid(2)).primaryImageAssetPath).toBe('/media/library-1.png');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('cancelling the staged choice makes the editor clean again', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2), { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await expect(unsavedHeader(page)).toBeVisible();
    await page.getByRole('button', { name: msg('en', 'menu.image.cancelChoice') }).click();
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('a failed assignment still confirms the fields that were saved and reports the image', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    stub.fail('PUT', /food-image-suggestions\/PRODUCT\//);
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await price(page).fill('88.00');
    await save(page).click();
    await expect(page.getByRole('status').filter({ hasText: msg('en', 'menu.image.savedWithoutSuggested') })).toBeVisible();
    expect(h.saved(pid(2)).price).toBe('88.00');
    await expect(price(page)).toHaveValue('88.00');
    expect(stub.product(pid(2)).primaryImageAssetPath).toBeNull();
  });

  test('changing the name after choosing makes the choice stale: Save is refused until it is cancelled', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    await nameInput(page).fill('Cheese Burger');
    await save(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'menu.image.selectionStale') })).toBeVisible();
    expect(stub.writes().filter((call) => !/food-image-suggestions$/.test(call.path))).toHaveLength(0);
  });
});

test.describe('header Save versus immediate size writes', () => {
  const sizePrice = (page, index) => page.locator('[id^="variant-price-"]').nth(index);
  const variantPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/variants\/[^/]+$/.test(call.path));
  const editSizePrice = async (page, index, value) => {
    await sizePrice(page, index).fill(value);
    await sizePrice(page, index).blur();
  };

  test('a delayed product response cannot overwrite a newer size-derived price or its baseline', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7)); // sizes 40.00 / 55.00 / 70.00: the price follows the cheapest
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    const late = stub.delayResponse('PATCH', /\/products\/[^/]+$/);
    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click(); // the server takes the rename at once; its answer (price 40.00) is slow
    await expect.poll(() => generalPatches(stub).length).toBe(1);

    await editSizePrice(page, 0, '35.00'); // an immediate size write meanwhile: the server price is now 35.00
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');
    expect(stub.product(pid(7)).basePrice).toBe('35.00');

    late.release(); // the OLDER answer arrives last
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');
    await expect(nameInput(page)).toHaveValue('Iced Coffee XL');
    await expect(unsavedHeader(page)).toHaveCount(0);

    // The baseline is the size-derived price too: nothing to save, and the next real edit sends only itself.
    await save(page).click();
    await expect(noChanges(page)).toBeVisible();
    await toggle(page, 'menu.badge.featured').click();
    await save(page).click();
    await expect.poll(() => generalPatches(stub).length).toBe(2);
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ name: 'Iced Coffee XL' }, { featured: true }]);
    expect(stub.product(pid(7)).basePrice).toBe('35.00');
    expect(h.saved(pid(7)).name).toBe('Iced Coffee XL');
  });

  test('a size write already running when Save is clicked finishes first; the typed edits stay and are then saved against the settled state', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2)); // no sizes: the price is typed
    await price(page).fill('50.00');
    const heldSize = stub.hold('POST', /\/products\/[^/]+\/variants$/);
    await page.locator('#variant-new-name').fill('Small');
    await page.locator('#variant-new-price').fill('60.00');
    await page.getByRole('button', { name: msg('en', 'variants.add'), exact: true }).click();
    await expect.poll(() => heldSize.parked.length).toBe(1);

    await nameInput(page).fill('Spicy Chicken Burger 2');
    await save(page).click(); // the size write is still running
    await expect(price(page)).toHaveValue('50.00'); // nothing typed is lost while it waits
    await expect(nameInput(page)).toHaveValue('Spicy Chicken Burger 2');
    await expect(unsavedHeader(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(0); // no product write races the size write

    heldSize.release();
    await expect(savedNotice(page)).toBeVisible();
    // The price is now derived from the new size, so the stale typed 50.00 is never written over it.
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ name: 'Spicy Chicken Burger 2' }]);
    await expect(page.locator('#product-size-price')).toContainText('60.00 EGP');
    expect(h.saved(pid(2))).toMatchObject({ name: 'Spicy Chicken Burger 2', price: '60.00' });
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('delete then reload: a Save clicked while the size list is still reloading waits for it, so the price it shows is the settled one', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7)); // 40.00 / 55.00 / 70.00
    answerDialogs(page, true);
    const reloading = stub.hold('GET', /\/products\/[^/]+\/variants$/); // the list read that follows the delete
    await page.getByRole('button', { name: msg('en', 'variants.delete'), exact: true }).first().click(); // the cheapest size
    await expect.poll(() => reloading.parked.length).toBe(1);
    expect(stub.product(pid(7)).basePrice).toBe('55.00'); // the Backend already re-derived the price

    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click();
    await expect(nameInput(page)).toHaveValue('Iced Coffee XL'); // nothing typed is lost while it waits
    expect(generalPatches(stub)).toHaveLength(0); // no product write races the unfinished reload

    reloading.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ name: 'Iced Coffee XL' }]);
    await expect(page.locator('#product-size-price')).toContainText('55.00 EGP'); // never the deleted size's 40.00
    await expect(unsavedHeader(page)).toHaveCount(0);
    expect(stub.variants(pid(7)).map((variant) => variant.price)).toEqual(['55.00', '70.00']);
  });

  test('a failed size write is followed by a reload: a Save clicked meanwhile waits for that reload too', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    stub.fail('PATCH', /\/variants\/[^/]+$/);
    const reloading = stub.hold('GET', /\/products\/[^/]+\/variants$/);
    await editSizePrice(page, 0, '35.00');
    await expect.poll(() => reloading.parked.length).toBe(1);

    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click();
    expect(generalPatches(stub)).toHaveLength(0);

    reloading.release();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub).map((call) => call.body)).toEqual([{ name: 'Iced Coffee XL' }]);
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP'); // the failed edit changed nothing
    expect(variantPatches(stub)).toHaveLength(1);
  });

  test('a size price confirmed while the availability write is still running survives the final reconciliation', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7)); // 40.00 / 55.00 / 70.00
    const slowAvailability = stub.delayResponse('PATCH', /\/availability$/);
    await nameInput(page).fill('Iced Coffee XL');
    await availableSwitch(page).click();
    await save(page).click();
    await expect.poll(() => availabilityPatches(stub).length).toBe(1); // the generic write is done, availability is in flight

    await editSizePrice(page, 0, '35.00'); // a newer size-derived price, confirmed before Save finishes
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');

    slowAvailability.release();
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');
    await expect(unsavedHeader(page)).toHaveCount(0);
    await save(page).click();
    await expect(noChanges(page)).toBeVisible(); // the baseline is the newer price too
    expect(stub.product(pid(7)).basePrice).toBe('35.00');
  });

  test('an availability-only save does not put the old price back over a size price confirmed meanwhile', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    const slowAvailability = stub.delayResponse('PATCH', /\/availability$/);
    await availableSwitch(page).click();
    await save(page).click(); // no generic write at all
    await expect.poll(() => availabilityPatches(stub).length).toBe(1);
    expect(generalPatches(stub)).toHaveLength(0);

    await editSizePrice(page, 0, '35.00');
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');

    slowAvailability.release();
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');
    await expect(unsavedHeader(page)).toHaveCount(0);
    await save(page).click();
    await expect(noChanges(page)).toBeVisible();
  });

  test('a size price confirmed while a staged image choice is being assigned survives the final reconciliation', async ({ page, context }) => {
    const candidate = { imageId: 'img-1', expectedRevision: 3, assetPath: '/media/library-1.png' };
    const stub = await h.openEditor(page, context, pid(7), { before: (s) => { s.state.foodImageCandidates = [candidate]; } });
    await page.getByRole('button', { name: msg('en', 'menu.image.suggest'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    const slowAssign = stub.delayResponse('PUT', /food-image-suggestions\/PRODUCT\//);
    await toggle(page, 'menu.badge.featured').click();
    await save(page).click();
    await expect.poll(() => stub.writes().filter((call) => /food-image-suggestions\/PRODUCT\//.test(call.path)).length).toBe(1);

    await editSizePrice(page, 0, '35.00');
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');

    slowAssign.release();
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('35.00 EGP');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('with no newer local size change, the fresh server price from the answer is kept, not the older loaded size snapshot', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7)); // the editor loaded the sizes at 40.00 / 55.00 / 70.00
    // Someone else cheapened the first size after this editor loaded: the Backend price is now 38.00.
    stub.variants(pid(7))[0].price = '38.00';
    stub.moveExternally(pid(7), { basePrice: '38.00' });
    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)[0].body).toEqual({ name: 'Iced Coffee XL' });
    // The size list is still the older loaded snapshot, so the display remains 40.00 until sizes reload.
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    expect(stub.product(pid(7)).basePrice).toBe('38.00');
    await expect(unsavedHeader(page)).toHaveCount(0);
    await save(page).click();
    await expect(noChanges(page)).toBeVisible();
  });

  test('a size edit that confirms the same price changes nothing: the fresh answer still stands', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    const late = stub.delayResponse('PATCH', /\/products\/[^/]+$/);
    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click();
    await expect.poll(() => generalPatches(stub).length).toBe(1);
    await editSizePrice(page, 1, '58.00'); // not the cheapest: the derived price stays 40.00
    await expect.poll(() => variantPatches(stub).length).toBe(1);
    late.release();
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    await expect(unsavedHeader(page)).toHaveCount(0);
  });

  test('size edits stay immediate while a header save is in flight and are never queued behind it', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(7));
    const late = stub.delayResponse('PATCH', /\/products\/[^/]+$/);
    await nameInput(page).fill('Iced Coffee XL');
    await save(page).click();
    await expect.poll(() => generalPatches(stub).length).toBe(1);
    await editSizePrice(page, 1, '58.00'); // a size that is not the cheapest
    await expect.poll(() => variantPatches(stub).length).toBe(1);
    expect(variantPatches(stub)[0].body).toEqual({ price: '58.00' });
    late.release();
    await expect(savedNotice(page)).toBeVisible();
    await expect(page.locator('#product-size-price')).toContainText('40.00 EGP');
    expect(stub.variants(pid(7)).map((variant) => variant.price)).toEqual(['40.00', '58.00', '70.00']);
    await expect(unsavedHeader(page)).toHaveCount(0);
  });
});

test.describe('a confirmed server image state is never replaced by an older path', () => {
  const withImage = (s) => { s.product(pid(2)).primaryImageAssetPath = '/media/old-photo.png'; };
  const photo = (page) => page.locator('img[src$="/media/old-photo.png"]');

  test('the image was removed elsewhere: the next save confirms "no image" and the editor stops showing the old one', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { before: withImage });
    await expect(photo(page)).toHaveCount(1);
    stub.moveExternally(pid(2), { primaryImageAssetPath: null }); // another user removed the photo after this editor loaded
    await price(page).fill('99.90');
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    await expect(photo(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: msg('en', 'menu.image.remove') })).toHaveCount(0);
    expect(generalPatches(stub)[0].body).toEqual({ basePrice: '99.90' });
  });

  test('a staged choice is assigned against the confirmed (empty) image state, not the stale one', async ({ page, context }) => {
    const candidate = { imageId: 'img-1', expectedRevision: 3, assetPath: '/media/library-1.png' };
    const stub = await h.openEditor(page, context, pid(2), { before: (s) => { withImage(s); s.state.foodImageCandidates = [candidate]; } });
    await page.getByRole('button', { name: msg('en', 'menu.image.suggestOther'), exact: true }).click();
    await page.getByRole('button', { name: msg('en', 'menu.image.choice', { count: 1 }) }).click();
    stub.moveExternally(pid(2), { primaryImageAssetPath: null });
    await price(page).fill('99.90');
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    const assign = stub.writes().find((call) => call.method === 'PUT' && /food-image-suggestions\/PRODUCT\//.test(call.path));
    expect(assign.body.expectedCurrentImageAssetPath).toBeNull();
  });

  test('a save with no product write keeps the image the editor already shows', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { before: withImage });
    await availableSwitch(page).click();
    await save(page).click();
    await expect(savedNotice(page)).toBeVisible();
    expect(generalPatches(stub)).toHaveLength(0);
    await expect(photo(page)).toHaveCount(1);
  });
});

test.describe('RTL and small screens', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('Arabic: the dirty indicator, partial-save notice and section labels fit at 320px without overflow', async ({ page, context }) => {
    const stub = await h.openEditor(page, context, pid(2), { locale: 'ar' });
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    stub.fail('PATCH', /\/availability$/);
    await page.locator('#product-basePrice').fill('88.00');
    await toggle(page, 'product.switch.available', 'ar').click();
    await expect(unsavedHeader(page, 'ar')).toBeVisible();
    expect(await h.noOverflow(page)).toBe(true);
    await h.shot(page, 'safe-save-dirty-ar-320');
    await h.saveButton(page).click();
    // The Arabic notice for a failed availability write (the reason is the Backend's own text).
    await expect(page.getByRole('status').filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    expect(await h.noOverflow(page)).toBe(true);
    await expect(unsavedHeader(page, 'ar')).toBeVisible();
    await h.shot(page, 'safe-save-partial-ar-320');
  });

  test('English: the indicator and notes fit at 320px without overflow', async ({ page, context }) => {
    await h.openEditor(page, context, pid(2));
    await price(page).fill('88.00');
    await expect(unsavedHeader(page)).toBeVisible();
    expect(await h.noOverflow(page)).toBe(true);
    await h.shot(page, 'safe-save-dirty-en-320', { fullPage: true });
  });
});
