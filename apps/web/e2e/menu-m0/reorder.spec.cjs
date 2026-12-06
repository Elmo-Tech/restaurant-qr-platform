/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-7: the reorder safety of the Staff Menu workspace -- the real Next.js UI against the in-memory stub
 * API (see `stub-api.cjs`). Read with that stub's caveat: it proves what the UI sends and shows, never what the
 * Backend decides.
 *
 * Covered here: one write per list at a time (the lock), a move made during a write (queued, never overlapping),
 * a write whose list the User has left (never applied), `ORDER_MISMATCH` (a specific message and an
 * authoritative reload), a failed write (the Backend's order comes back and the controls work again), and the
 * same rules in Arabic RTL and on a phone.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, pid, ID, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const down = (name, locale = 'en') => msg(locale, 'menu.reorder.down', { name });
const up = (name, locale = 'en') => msg(locale, 'menu.reorder.up', { name });

/** The reorder writes the stub recorded, in order. */
const orderWrites = (stub) => stub.writes().filter((call) => call.method === 'PUT' && /\/order$/.test(call.path));

test.describe('reorder safety', () => {
  test.use({ viewport: { width: 1024, height: 900 } });

  test('one write at a time: the controls wait while the order is being saved', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    // The write is in flight: the list says so, and the controls do not accept a second move.
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeDisabled();
    await expect(page.getByRole('button', { name: up('Spicy Chicken Burger') })).toBeDisabled();

    held.release();

    // Exactly one write went out, and the saved order is the one on screen.
    await expect.poll(() => orderWrites(stub).length).toBe(1);
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);
    await expect.poll(() => h.rowNames(page)).toEqual(['Spicy Chicken Burger', 'Classic Burger', 'Veggie Burger', 'Double Smash']);
    expect(stub.product(pid(2)).displayOrder).toBe(0);
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();
  });

  test('a move made while the write runs is sent after it, never at the same time', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);

    // Three moves in ONE tick: the first one starts the write, the other two are queued -- the control is
    // disabled only from the next render on, so the lock is what protects the list here.
    await page.evaluate((label) => {
      const button = [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === label);
      button.click();
      button.click();
      button.click();
    }, down('Classic Burger'));
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    expect(orderWrites(stub).length).toBe(1);

    held.release();

    // The queued write went out after the first one had finished.
    await expect.poll(() => orderWrites(stub).length).toBe(2);
    const writes = orderWrites(stub);
    expect(writes[1].body.productIds).toEqual([pid(2), pid(1), pid(3), pid(4)]);
    // The second write started only after the first had been answered: they never overlapped.
    expect(writes[1].at).toBeGreaterThanOrEqual(writes[0].answer.at);
    await expect.poll(() => h.rowNames(page)).toEqual(['Spicy Chicken Burger', 'Classic Burger', 'Veggie Burger', 'Double Smash']);
  });

  test('ORDER_MISMATCH explains itself in the Staff language and reloads the Backend order', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    stub.fail('PUT', /\/products\/order$/, { status: 409, code: 'ORDER_MISMATCH', message: 'The list changed.' });
    const readsBefore = stub.reads(/\/products\?/).length;
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    // A specific message, not the generic one.
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.failed') })).toHaveCount(0);

    // The Backend's order is authoritative: it is read again and shown.
    await expect.poll(() => stub.reads(/\/products\?/).length).toBeGreaterThan(readsBefore);
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    expect(stub.product(pid(1)).displayOrder).toBe(0);

    // Recoverable: the next move is accepted and saved.
    stub.clearRules();
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect.poll(() => orderWrites(stub).length).toBe(2);
    expect(stub.product(pid(2)).displayOrder).toBe(0);
  });

  test('a failed write reloads the Backend order and the controls work again', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    stub.fail('PUT', /\/products\/order$/, { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.failed') })).toBeVisible();
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);

    // The next move works: the lock was released and nothing is stuck.
    stub.clearRules();
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect.poll(() => orderWrites(stub).length).toBe(2);
    await expect.poll(() => h.rowNames(page)).toEqual(['Spicy Chicken Burger', 'Classic Burger', 'Veggie Burger', 'Double Smash']);
  });

  test('a write whose list the User has left never touches the list on screen', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();

    // The User leaves for another Category while the write is running.
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);

    held.release();
    await page.waitForTimeout(300);

    // The late answer belongs to the Category the User left: the list on screen is untouched and no error
    // about the other list is shown.
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') })).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.failed') })).toHaveCount(0);
  });

  test('a failure of a list the User has left is never shown, not even when they come back', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();

    // The User leaves for another Category while the write is running, and the list changes underneath them.
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    stub.state.products.splice(stub.state.products.findIndex((row) => row.id === pid(3)), 1);

    // The write is answered now -- and it fails: the list it was about is not the list the Backend has.
    held.release();
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') })).toHaveCount(0);

    // Coming back to that Category shows no stale failure either: it was explained (or never shown) once.
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') })).toHaveCount(0);
    await expect(page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.failed') })).toHaveCount(0);
  });

  test('the Category rail follows the same rules', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);

    // The rail's own reorder mode (the touch path).
    await page.getByRole('button', { name: msg('en', 'menu.reorder.start') }).click();
    const held = stub.hold('PUT', /\/categories\/order$/);
    await page.getByRole('button', { name: down('Burgers') }).click();

    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await expect(page.getByRole('button', { name: down('Burgers') })).toBeDisabled();

    held.release();
    await expect.poll(() => stub.writes().filter((call) => call.method === 'PUT' && /\/categories\/order$/.test(call.path)).length).toBe(1);
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);

    // The order the Backend stored is the one on screen.
    const categories = stub.state.categories.filter((row) => row.menuId === ID.menuMain).sort((a, b) => a.displayOrder - b.displayOrder);
    expect(categories.map((row) => row.id)).toEqual([ID.catDrinks, ID.catBurgers]);
  });

  test('Arabic RTL: the same lock, the same message', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { locale: 'ar' });
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger', 'ar') }).click();
    await expect(page.getByTestId('reorder-saving')).toHaveText(msg('ar', 'menu.reorder.saving'));
    await expect(page.getByRole('button', { name: down('Classic Burger', 'ar') })).toBeDisabled();
    held.release();

    stub.fail('PUT', /\/products\/order$/, { status: 409, code: 'ORDER_MISMATCH', message: 'The list changed.' });
    await page.getByRole('button', { name: down('Classic Burger', 'ar') }).click();
    await expect(page.getByRole('alert').filter({ hasText: msg('ar', 'menu.reorder.mismatch') })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });
});

test.describe('reorder safety on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test('the touch arrows wait for the running write', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeDisabled();
    // The touch target stays a real target.
    const box = await page.getByRole('button', { name: up('Classic Burger') }).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    held.release();
    await expect.poll(() => orderWrites(stub).length).toBe(1);
  });
});
