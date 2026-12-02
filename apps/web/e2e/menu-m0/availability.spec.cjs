/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Menu & Products M0 baseline: the one-tap sold-out switch in the product list -- confirmation, in-flight state,
 * failure restore, and the separation of INACTIVE (hidden) from SOLD_OUT (Approved UX, Flow 3).
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const isAvailabilityPatch = (call) => call.method === 'PATCH' && /\/products\/[^/]+\/availability$/.test(call.path);

test.describe('sold-out switch', () => {
  test('marking sold out shows the in-flight state, then the server-confirmed state, through the dedicated endpoint only', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const toggle = h.availabilitySwitch(page, 'Classic Burger');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');

    const parked = stub.hold('PATCH', /\/availability$/);
    await toggle.click();
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.updating'));
    // Nothing is claimed before the server answers: the confirmed state is still "available".
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    parked.release();

    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(h.row(page, 'Classic Burger')).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(h.row(page, 'Classic Burger')).not.toContainText(msg('en', 'menu.products.updating'));

    const patches = stub.writes();
    expect(patches).toHaveLength(1);
    expect(isAvailabilityPatch(patches[0])).toBe(true);
    expect(patches[0].path).toContain(`/products/${pid(1)}/availability`);
    expect(patches[0].body).toEqual({ availability: 'SOLD_OUT' });
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
    // The state the user now sees was read back from the server, not assumed.
    expect(stub.reads(/\/products$/).length).toBeGreaterThanOrEqual(2);
  });

  test('marking available again goes back through the same endpoint', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const toggle = h.availabilitySwitch(page, 'Double Smash');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(stub.writes().filter(isAvailabilityPatch).map((call) => call.body)).toEqual([{ availability: 'AVAILABLE' }]);
    expect(h.saved(pid(4)).availability).toBe('AVAILABLE');
  });

  test('works the same from a category view', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'false');
    expect(await h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
  });

  test('a failed update restores the confirmed state, explains the failure, and a retry succeeds', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const toggle = h.availabilitySwitch(page, 'Classic Burger');
    stub.fail('PATCH', /\/availability$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await toggle.click();

    await expect(page.getByRole('alert').filter({ hasText: 'Temporarily unavailable' })).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(h.row(page, 'Classic Burger')).not.toContainText(msg('en', 'menu.products.updating'));
    expect(h.saved(pid(1)).availability).toBe('AVAILABLE');

    stub.clearRules();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('alert').filter({ hasText: 'Temporarily unavailable' })).toHaveCount(0);
    expect(h.saved(pid(1)).availability).toBe('SOLD_OUT');
  });

  test('a permission refusal is shown in the Staff language and nothing changes', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    stub.fail('PATCH', /\/availability$/, { status: 403, code: 'PERMISSION_DENIED', message: 'You do not have permission to perform this action.' });
    await h.availabilitySwitch(page, 'Spicy Chicken Burger').click();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'error.PERMISSION_DENIED') })).toBeVisible();
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'true');
    expect(h.saved(pid(2)).availability).toBe('AVAILABLE');
  });

  test('a product that no longer exists is dropped by a refresh instead of showing an error', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    stub.state.products.splice(stub.state.products.findIndex((row) => row.id === pid(2)), 1);
    await h.availabilitySwitch(page, 'Spicy Chicken Burger').click();
    await expect(h.row(page, 'Spicy Chicken Burger')).toHaveCount(0);
    await expect(h.alerts(page)).toHaveCount(0);
    expect(await h.rowNames(page)).toHaveLength(6);
  });

  test('hidden (INACTIVE) and sold out are independent: selling out a hidden product keeps it hidden', async ({ page, context }) => {
    await h.openMenu(page, context);
    const veggie = h.row(page, 'Veggie Burger');
    await expect(veggie).toContainText(msg('en', 'menu.products.state.hidden'));
    await expect(veggie).toContainText(msg('en', 'menu.products.state.available'));
    await h.availabilitySwitch(page, 'Veggie Burger').click();
    await expect(veggie).toContainText(msg('en', 'menu.products.state.soldOut'));
    await expect(veggie).toContainText(msg('en', 'menu.products.state.hidden'));
    expect(h.saved(pid(3))).toMatchObject({ status: 'INACTIVE', availability: 'SOLD_OUT' });
  });

  test('state is carried by text and the switch role, not by colour alone', async ({ page, context }) => {
    await h.openMenu(page, context);
    const soldOut = h.row(page, 'Double Smash');
    await expect(soldOut.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    await expect(soldOut).toContainText(msg('en', 'menu.products.state.soldOut'));
    const available = h.row(page, 'Classic Burger');
    await expect(available.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(available).toContainText(msg('en', 'menu.products.state.available'));
  });

  test('the switch is reachable and operable by keyboard', async ({ page, context }) => {
    await h.openMenu(page, context);
    const toggle = h.availabilitySwitch(page, 'Cola');
    await toggle.focus();
    await page.keyboard.press('Space');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(h.saved(pid(6)).availability).toBe('SOLD_OUT');
  });
});
