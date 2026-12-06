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
 *
 * Reconciliation (the second `describe`): the optimistic order is kept apart from the authoritative lists, a failed or
 * uncertain write is reconciled even when the User has left its list, a revisited list is read again once its write
 * settled, an abandoned queued order never reaches "All products", the list stays locked until the authoritative
 * read succeeded, and a failed read is retried without repeating the write.
 *
 * Membership and Category order (the third `describe`): after `ORDER_MISMATCH` the recovery reflects the Products that
 * were added to or removed from the Category (snapshot, "All products", counts) while a confirmed availability stays,
 * and a confirmed Category order -- or the Category order the Backend answers during a recovery -- rebuilds a visible
 * "All products" view.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct } = require('./stub-api.cjs');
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

/** The per-Category Product read of Burgers (the whole-catalogue read has no `categoryId`). */
const BURGERS_READ = new RegExp(`categoryId=${ID.catBurgers}`);
const burgerReads = (stub) => stub.reads(/\/products\?/).filter((call) => BURGERS_READ.test(call.query));
const catalogueReads = (stub) => stub.reads(/\/products$/);
const BURGERS_ORIGINAL = ['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash'];
const BURGERS_MOVED = ['Spicy Chicken Burger', 'Classic Burger', 'Veggie Burger', 'Double Smash'];
const failed = (locale = 'en') => msg(locale, 'menu.reorder.failed');
const recoveryFailed = (locale = 'en') => msg(locale, 'menu.reorder.recoveryFailed');

test.describe('reorder reconciliation', () => {
  test.use({ viewport: { width: 1024, height: 900 } });

  test('a failed reorder after navigating to All products leaves no guess behind and is reconciled', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();

    // The User leaves for "All products" while the write is running. The view is built from the authoritative
    // snapshot: the unconfirmed move is not in it.
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
    expect((await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_ORIGINAL);

    // The write fails (nothing was applied).
    const burgerReadsBefore = burgerReads(stub).length;
    const catalogueReadsBefore = catalogueReads(stub).length;
    held.failOnRelease = { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' };
    held.release();

    // Burgers is read again although the User is not on it -- and only Burgers: no whole-catalogue read.
    await expect.poll(() => burgerReads(stub).length).toBeGreaterThan(burgerReadsBefore);
    expect(catalogueReads(stub).length).toBe(catalogueReadsBefore);
    expect((await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_ORIGINAL);
    // The failure belongs to a list that is not on screen: it is not explained here.
    await expect(h.alerts(page)).toHaveCount(0);
    expect(orderWrites(stub)).toHaveLength(1);

    // Back in Burgers: the Backend's order, the controls work again, nothing is stuck.
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_ORIGINAL);
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    await expect(h.alerts(page)).toHaveCount(0);
  });

  test('away and back before a successful write settles: the list is read again once the write is over', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();

    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    await h.categoryButton(page, 'Burgers').click();

    // What the Backend answers while the write is still running is the old order -- and the list is still locked.
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_ORIGINAL);
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeDisabled();
    await expect(page.getByRole('button', { name: up('Spicy Chicken Burger') })).toBeDisabled();

    const readsBefore = burgerReads(stub).length;
    held.release();

    // The write is over: the revisited list is revalidated, not left with what was read mid-write.
    await expect.poll(() => burgerReads(stub).length).toBeGreaterThan(readsBefore);
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_MOVED);
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();
    await expect(h.alerts(page)).toHaveCount(0);
    expect(orderWrites(stub)).toHaveLength(1);
    expect(stub.product(pid(2)).displayOrder).toBe(0);
  });

  test('an abandoned queued reorder never reaches All products and is never sent', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    // Two different moves in ONE tick: the first starts the write, the second (Double Smash up) is queued behind it.
    await page.evaluate(([first, second]) => {
      const click = (label) => [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === label).click();
      click(first);
      click(second);
    }, [down('Classic Burger'), up('Double Smash')]);
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    // The list shows the newest move (the optimistic order laid over the authoritative list; both taps were made
    // on the same rendered list, so the second order is "Double Smash up" alone)...
    await expect.poll(() => h.rowNames(page)).toEqual(['Classic Burger', 'Spicy Chicken Burger', 'Double Smash', 'Veggie Burger']);
    expect(orderWrites(stub)).toHaveLength(1);

    // ...but "All products" is built from what the Backend confirmed: neither move is in it.
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
    expect((await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_ORIGINAL);

    held.release();
    // The write that was already on its way is confirmed: All products follows it -- and only it.
    await expect.poll(async () => (await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_MOVED);
    await page.waitForTimeout(300);
    // The queued order was dropped with the list: it was never sent.
    expect(orderWrites(stub)).toHaveLength(1);
    expect(stub.product(pid(4)).displayOrder).toBe(3);
    expect((await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_MOVED);

    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_MOVED);
    await expect(h.alerts(page)).toHaveCount(0);
  });

  test('while the reload is delayed the list stays locked and a second reorder is refused', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    stub.fail('PUT', /\/products\/order$/, { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1 });
    const reload = stub.hold('GET', /\/products$/, { query: BURGERS_READ });
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    // The write failed and the Backend's order is being read: the list says so, shows the last confirmed order
    // (not the guess) and accepts nothing.
    await expect(page.getByTestId('reorder-recovering')).toBeVisible();
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_ORIGINAL);
    await expect(page.getByRole('button', { name: down('Spicy Chicken Burger') })).toBeDisabled();
    await expect(page.getByRole('button', { name: up('Spicy Chicken Burger') })).toBeDisabled();

    // A tap that gets past the disabled control (a stale event) is still refused: no write, no new order.
    await page.evaluate((label) => {
      const button = [...document.querySelectorAll('button')].find((el) => el.getAttribute('aria-label') === label);
      button.disabled = false;
      button.click();
    }, down('Spicy Chicken Burger'));
    await page.waitForTimeout(300);
    expect(orderWrites(stub)).toHaveLength(1);
    expect(await h.rowNames(page)).toEqual(BURGERS_ORIGINAL);

    reload.release();
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    // Reloaded: now the failure can be explained truthfully ("the list was reloaded"), and the controls are back.
    await expect(page.getByRole('alert').filter({ hasText: failed() })).toBeVisible();
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();

    // The next move is built on the reconciled list and is accepted.
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect.poll(() => orderWrites(stub).length).toBe(2);
    expect(orderWrites(stub)[1].body.productIds).toEqual([pid(2), pid(1), pid(3), pid(4)]);
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_MOVED);
  });

  test('a failed reload says so honestly and Retry reads again without repeating the write', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    stub.fail('PUT', /\/products\/order$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1 });
    stub.fail('GET', /\/products$/, { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1, query: BURGERS_READ });
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    // The save failed AND the saved order could not be read back: an honest message with a Retry, controls locked.
    const alert = page.getByRole('alert').filter({ hasText: recoveryFailed() });
    await expect(alert).toBeVisible();
    await expect(alert.getByRole('button', { name: msg('en', 'common.retry') })).toBeVisible();
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    await expect(page.getByRole('button', { name: down('Spicy Chicken Burger') })).toBeDisabled();
    await expect(page.getByRole('button', { name: up('Spicy Chicken Burger') })).toBeDisabled();
    expect(orderWrites(stub)).toHaveLength(1);

    // Somebody else changed the order meanwhile: only a real read can show it.
    stub.moveExternally(pid(4), { displayOrder: -1 });
    const readsBefore = burgerReads(stub).length;
    await alert.getByRole('button', { name: msg('en', 'common.retry') }).click();

    await expect(page.getByRole('alert').filter({ hasText: recoveryFailed() })).toHaveCount(0);
    await expect.poll(() => burgerReads(stub).length).toBeGreaterThan(readsBefore);
    await expect.poll(() => h.rowNames(page)).toEqual(['Double Smash', 'Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger']);
    // Retry read; it did not write: still the one write that failed.
    expect(orderWrites(stub)).toHaveLength(1);
    // The reload happened, so the original failure is now explained and the controls are back.
    await expect(page.getByRole('alert').filter({ hasText: failed() })).toBeVisible();
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();
  });

  test('an unrelated list is not locked by another list\'s recovery', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);

    // The Category rail's write fails and its reload is delayed...
    await page.getByRole('button', { name: msg('en', 'menu.reorder.start') }).click();
    stub.fail('PUT', /\/categories\/order$/, { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1 });
    const reload = stub.hold('GET', /\/categories$/);
    await page.getByRole('button', { name: down('Burgers') }).click();
    await expect(page.getByTestId('reorder-recovering')).toBeVisible();
    await expect(page.getByRole('button', { name: down('Burgers') })).toBeDisabled();

    // ...while the Products of a Category are still reorderable: a different scope.
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    await page.getByRole('button', { name: down('Mint Lemonade') }).click();
    await expect.poll(() => orderWrites(stub).filter((call) => /\/products\/order$/.test(call.path)).length).toBe(1);
    await expect.poll(() => h.rowNames(page)).toEqual(['Cola', 'Mint Lemonade', 'Iced Coffee']);

    reload.release();
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
  });

  test('a stale reorder reconcile never puts back an availability that was confirmed meanwhile', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'true');

    stub.fail('PUT', /\/products\/order$/, { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1 });
    // The reconcile read is taken now (with Spicy Chicken Burger still available) but its answer arrives late.
    const stale = stub.delayResponse('GET', /\/products$/, { query: BURGERS_READ });
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-recovering')).toBeVisible();

    // Meanwhile the Backend confirms Spicy Chicken Burger as sold out.
    await h.availabilitySwitch(page, 'Spicy Chicken Burger').click();
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');

    stale.release();
    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    // The late, older answer did not overwrite the confirmed state -- in the list or in "All products".
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');
    expect(h.saved(pid(2)).availability).toBe('SOLD_OUT');
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(7);
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');
    expect((await h.rowNames(page)).slice(0, 4)).toEqual(BURGERS_ORIGINAL);
  });
});

const ALL_ORIGINAL = ['Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash', 'Mint Lemonade', 'Cola', 'Iced Coffee'];
const BURGERS_CHANGED = ['Classic Burger', 'Spicy Chicken Burger', 'Double Smash', 'Fries Platter', 'Onion Rings'];
const DRINKS = ['Mint Lemonade', 'Cola', 'Iced Coffee'];
const endsWith = (n) => new RegExp(`${n}\\s*$`);

/** Somebody else removes Veggie Burger from Burgers and adds two Products to it: the Backend's list no longer matches. */
function changeBurgersExternally(stub) {
  stub.state.products.splice(stub.state.products.findIndex((row) => row.id === pid(3)), 1);
  stub.state.products.push(makeProduct({ n: 500, categoryId: ID.catBurgers, name: 'Fries Platter', price: '35.00', order: 4 }));
  stub.state.products.push(makeProduct({ n: 501, categoryId: ID.catBurgers, name: 'Onion Rings', price: '28.00', order: 5 }));
}

test.describe('reorder membership and Category order', () => {
  test.use({ viewport: { width: 1024, height: 900 } });

  test('ORDER_MISMATCH while the User is on All products: added and removed Products reach the snapshot, the view and the counts', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toEqual(ALL_ORIGINAL);
    await expect(h.allProductsButton(page)).toHaveText(endsWith(7));
    await expect(h.categoryButton(page, 'Burgers')).toHaveText(endsWith(4));

    changeBurgersExternally(stub);
    const catalogueReadsBefore = catalogueReads(stub).length;
    held.release(); // the Backend answers 409 ORDER_MISMATCH: the list it holds is not the one that was sent

    // The Backend's actual membership of Burgers: Veggie Burger gone, two Products added -- in the view the User is
    // looking at, in the rail's counts, and without reading the whole catalogue.
    await expect.poll(() => h.rowNames(page)).toEqual([...BURGERS_CHANGED, ...DRINKS]);
    await expect(h.allProductsButton(page)).toHaveText(endsWith(8));
    await expect(h.categoryButton(page, 'Burgers')).toHaveText(endsWith(5));
    await expect(h.categoryButton(page, 'Drinks')).toHaveText(endsWith(3));
    expect(catalogueReads(stub).length).toBe(catalogueReadsBefore);
    expect(orderWrites(stub)).toHaveLength(1);
    // The failure belongs to a list that is not on screen.
    await expect(h.alerts(page)).toHaveCount(0);

    // Coming back: the same list, from the Backend, with the controls available.
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_CHANGED);
    await expect(page.getByRole('button', { name: down('Classic Burger') })).toBeEnabled();
  });

  test('a membership reconcile keeps an availability that was confirmed while it was on its way', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    const held = stub.hold('PUT', /\/products\/order$/);
    await page.getByRole('button', { name: down('Classic Burger') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toEqual(ALL_ORIGINAL);

    changeBurgersExternally(stub);
    // The reconcile read is taken at once (Spicy Chicken Burger still available in it) and answered late; the
    // whole-catalogue read that follows the availability write is parked, so only the reconcile can change the view.
    const lateReconcile = stub.delayResponse('GET', /\/products$/, { query: BURGERS_READ });
    const burgersReadsBefore = burgerReads(stub).length;
    held.release();
    await expect.poll(() => burgerReads(stub).length).toBeGreaterThan(burgersReadsBefore);

    const fullRead = stub.hold('GET', /\/products$/, { query: /^$/ });
    await h.availabilitySwitch(page, 'Spicy Chicken Burger').click();
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');
    expect(h.saved(pid(2)).availability).toBe('SOLD_OUT');

    lateReconcile.release();
    // The late answer brought the new membership; it did not put the old availability back.
    await expect.poll(() => h.rowNames(page)).toEqual([...BURGERS_CHANGED, ...DRINKS]);
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');
    await expect(h.categoryButton(page, 'Burgers')).toHaveText(endsWith(5));

    fullRead.release();
    await expect.poll(() => h.rowNames(page)).toEqual([...BURGERS_CHANGED, ...DRINKS]);
    await expect(h.availabilitySwitch(page, 'Spicy Chicken Burger')).toHaveAttribute('aria-checked', 'false');
    await expect(h.alerts(page)).toHaveCount(0);
  });

  test('ORDER_MISMATCH inside the Category: the list, the counts and later navigation follow the Backend, and the wording says the list changed', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);

    changeBurgersExternally(stub);
    await page.getByRole('button', { name: down('Classic Burger') }).click();

    // The explanation does not claim that somebody reordered: items may have been added or removed.
    const notice = page.getByRole('alert').filter({ hasText: msg('en', 'menu.reorder.mismatch') });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(/changed/);
    await expect(notice).toContainText(/added, removed or reordered/);
    await expect(notice).not.toContainText(/was reordered somewhere else/);
    await expect.poll(() => h.rowNames(page)).toEqual(BURGERS_CHANGED);
    await expect(h.categoryButton(page, 'Burgers')).toHaveText(endsWith(5));
    await expect(h.allProductsButton(page)).toHaveText(endsWith(8));

    // Ordinary navigation afterwards reads nothing: "All products" is served from the reconciled snapshot.
    const requestsBefore = stub.state.calls.length;
    await h.allProductsButton(page).click();
    await expect.poll(() => h.rowNames(page)).toEqual([...BURGERS_CHANGED, ...DRINKS]);
    expect(stub.state.calls.length).toBe(requestsBefore);
  });

  test('a confirmed Category reorder rebuilds the visible All products ordering', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect.poll(() => h.rowNames(page)).toEqual(ALL_ORIGINAL);
    const catalogueReadsBefore = catalogueReads(stub).length;

    await page.getByRole('button', { name: msg('en', 'menu.reorder.start') }).click();
    const held = stub.hold('PUT', /\/categories\/order$/);
    await page.getByRole('button', { name: down('Burgers') }).click();
    await expect(page.getByTestId('reorder-saving')).toBeVisible();
    // Nothing is confirmed yet: the Products stay in the confirmed Category order.
    expect(await h.rowNames(page)).toEqual(ALL_ORIGINAL);

    held.release();
    await expect.poll(() => h.rowNames(page)).toEqual([...DRINKS, 'Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    await expect(page.getByTestId('reorder-saving')).toHaveCount(0);
    expect(catalogueReads(stub).length).toBe(catalogueReadsBefore);
  });

  test('the Category order the Backend answers during a recovery rebuilds the visible All products ordering', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect.poll(() => h.rowNames(page)).toEqual(ALL_ORIGINAL);
    const catalogueReadsBefore = catalogueReads(stub).length;

    await page.getByRole('button', { name: msg('en', 'menu.reorder.start') }).click();
    stub.fail('PUT', /\/categories\/order$/, { status: 500, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable', times: 1 });
    const reload = stub.hold('GET', /\/categories$/);
    await page.getByRole('button', { name: down('Burgers') }).click();
    await expect(page.getByTestId('reorder-recovering')).toBeVisible();
    // The guess is not in the view while the reload runs.
    expect(await h.rowNames(page)).toEqual(ALL_ORIGINAL);

    // Meanwhile the Backend's Category order became Drinks, Burgers (somebody else's change).
    stub.state.categories.find((row) => row.id === ID.catDrinks).displayOrder = -1;
    reload.release();

    await expect(page.getByTestId('reorder-recovering')).toHaveCount(0);
    await expect.poll(() => h.rowNames(page)).toEqual([...DRINKS, 'Classic Burger', 'Spicy Chicken Burger', 'Veggie Burger', 'Double Smash']);
    expect(catalogueReads(stub).length).toBe(catalogueReadsBefore);
    expect(stub.writes().filter((call) => /\/categories\/order$/.test(call.path))).toHaveLength(1);
  });
});
