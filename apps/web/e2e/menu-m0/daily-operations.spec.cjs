/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-3 (Daily Operations Strip) browser regressions, on the menu-m0 harness. The strip above the Product list says
 * how many products of the scope on screen are temporarily sold out and how many are hidden from the guest menu:
 *   - counts come from the loaded, current list of that scope only (a Category, or All products of the Menu);
 *   - availability and visibility are independent: a product that is both is counted under both;
 *   - the strip is absent when neither exists, and while the list is loading or its last load failed (counts unknown);
 *   - each chip applies the list's EXISTING filter (a read: read-only members get it too) and costs no API request;
 *   - confirmed availability writes are reflected at once and never reverted by older list responses;
 *   - the 6A-2 per-product locks and category-keyed filter reset are untouched.
 * The stub is UI evidence only, not Backend evidence.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { makeProduct, ID, pid } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const VIEW_ONLY = ['menu.view'];

const strip = (page) => page.getByTestId('daily-operations-strip');
const soldOutChip = (page, count, locale = 'en') => strip(page).getByRole('button', { name: msg(locale, 'menu.ops.soldOut', { count }) });
const hiddenChip = (page, count, locale = 'en') => strip(page).getByRole('button', { name: msg(locale, 'menu.ops.hidden', { count }) });
const availabilityPath = (n) => new RegExp(`/products/${pid(n)}/availability$`);
const availabilityPatches = (stub) => stub.writes().filter((call) => call.method === 'PATCH' && /\/availability$/.test(call.path));
const productReads = (stub) => stub.reads(/\/products(\?|$)/).length;

// Default catalogue, Main menu: Burgers = Classic, Spicy, Veggie (INACTIVE), Double Smash (SOLD_OUT); Drinks = Mint, Cola, Iced Coffee.
// So "All products" has 1 sold out + 1 hidden, Burgers the same, Drinks none.

test.describe('counts, scope and overlap', () => {
  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    test(`${locale.toUpperCase()}: the strip counts sold-out and hidden products of the scope on screen`, async ({ page, context }) => {
      await h.openMenu(page, context, { locale });
      await expect(page.locator('html')).toHaveAttribute('dir', dir);
      await expect(strip(page)).toBeVisible();
      await expect(strip(page)).toContainText(msg(locale, 'menu.ops.label'));
      await expect(soldOutChip(page, 1, locale)).toBeVisible();
      await expect(hiddenChip(page, 1, locale)).toBeVisible();
      // Wording is plain; no enum name.
      expect(await strip(page).innerText()).not.toMatch(/INACTIVE|SOLD_OUT|AVAILABLE/);
    });
  }

  test('a product that is both hidden and sold out is counted under both, never merged into one number', async ({ page, context }) => {
    await h.openMenu(page, context, { before: (stub) => { stub.product(pid(3)).availability = 'SOLD_OUT'; } }); // Veggie: INACTIVE + SOLD_OUT
    await expect(soldOutChip(page, 2)).toBeVisible(); // Double Smash + Veggie
    await expect(hiddenChip(page, 1)).toBeVisible(); // Veggie only
    await expect(strip(page)).not.toContainText('3');
  });

  test('a hidden product that is still available counts only as hidden; a sold-out visible one only as sold out', async ({ page, context }) => {
    await h.openMenu(page, context);
    await expect(soldOutChip(page, 1)).toBeVisible(); // Double Smash (visible) -- not Veggie (hidden, available)
    await expect(hiddenChip(page, 1)).toBeVisible(); // Veggie -- not Double Smash
    await soldOutChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    await hiddenChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
  });

  test('counts follow the scope: a Category counts its own products, All products the whole Menu, and an empty chip is not shown', async ({ page, context }) => {
    await h.openMenu(page, context, { before: (stub) => { stub.product(pid(6)).availability = 'SOLD_OUT'; } }); // Cola
    await expect(soldOutChip(page, 2)).toBeVisible(); // All: Double Smash + Cola
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toEqual(['Mint Lemonade', 'Cola', 'Iced Coffee']);
    await expect(soldOutChip(page, 1)).toBeVisible(); // Drinks: Cola only
    await expect(strip(page).getByRole('button', { name: /hidden|مخفي/ })).toHaveCount(0); // nothing hidden here
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await expect(soldOutChip(page, 1)).toBeVisible(); // Burgers: Double Smash
    await expect(hiddenChip(page, 1)).toBeVisible(); // Burgers: Veggie
  });

  test('the strip is absent when nothing is sold out or hidden', async ({ page, context }) => {
    await h.openMenu(page, context, { before: (stub) => { stub.product(pid(3)).status = 'ACTIVE'; stub.product(pid(4)).availability = 'AVAILABLE'; } });
    expect(await h.rowNames(page)).toHaveLength(7);
    await expect(strip(page)).toHaveCount(0);
    await expect(page.getByText(msg('en', 'menu.ops.label'))).toHaveCount(0);
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    await expect(strip(page)).toHaveCount(0); // and a Category with nothing to act on shows none
  });

  test('a menu with no products shows no strip', async ({ page, context }) => {
    const { seedCatalogue } = require('./stub-api.cjs');
    const catalogue = seedCatalogue();
    catalogue.products = [];
    await h.openMenu(page, context, { catalogue, wait: 'none' });
    await h.allProductsButton(page).click();
    await expect(page.getByText(msg('en', 'menu.products.emptyAllTitle'))).toBeVisible();
    await expect(strip(page)).toHaveCount(0);
  });
});

test.describe('chips apply the existing list filters', () => {
  test('the sold-out chip applies the availability filter, shows exactly the counted products, and toggles off', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    const reads = productReads(stub);
    await soldOutChip(page, 1).click();
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    // Counts describe the loaded scope, not the filtered rows.
    await expect(hiddenChip(page, 1)).toBeVisible();

    await soldOutChip(page, 1).click(); // tap again: its own filter is cleared
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    expect(await h.rowNames(page)).toHaveLength(7);
    expect(productReads(stub)).toBe(reads); // a filter is a local read of the loaded list: no request
    expect(stub.writes()).toHaveLength(0);
  });

  test('the hidden chip applies the status filter and replaces whatever search or other filter was set, so rows match the count', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.searchBox(page).fill('burger');
    await h.availabilityFilter(page).selectOption('AVAILABLE');
    await hiddenChip(page, 1).click();
    await expect(h.searchBox(page)).toHaveValue('');
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await expect(h.statusFilter(page)).toHaveValue('INACTIVE');
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    // The select reflects it too: the chip drives the existing control, not a parallel state.
    await h.statusFilter(page).selectOption('ALL');
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    expect(await h.rowNames(page)).toHaveLength(7);
  });

  test('the chips and the filters stay in step both ways, and Clear filters still works after a chip', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.availabilityFilter(page).selectOption('SOLD_OUT'); // set by hand
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    await h.statusFilter(page).selectOption('INACTIVE'); // both: nothing is hidden AND sold out
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(msg('en', 'menu.products.noMatch'))).toBeVisible();
    await page.getByRole('button', { name: msg('en', 'menu.products.clearFilters') }).click();
    expect(await h.rowNames(page)).toHaveLength(7);
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    await expect(hiddenChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
  });

  test('a chip is applied to the scope it is in: navigating to a Category still resets the filters, as before', async ({ page, context }) => {
    await h.openMenu(page, context);
    await soldOutChip(page, 1).click();
    await expect(h.availabilityFilter(page)).toHaveValue('SOLD_OUT');
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4); // not filtered
    await expect(h.availabilityFilter(page)).toHaveValue('ALL');
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    await expect(h.searchBox(page)).toHaveValue('');
    await expect(soldOutChip(page, 1)).toHaveAttribute('aria-pressed', 'false');
    await hiddenChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    await h.allProductsButton(page).click();
    await expect(h.statusFilter(page)).toHaveValue('ALL');
    expect(await h.rowNames(page)).toHaveLength(7);
  });
});

test.describe('read-only members', () => {
  test('the strip is a read for a view-only member too: filters, no mutation control, no request', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: VIEW_ONLY });
    await expect(strip(page)).toBeVisible();
    await expect(strip(page).getByRole('button')).toHaveCount(2); // the two filter chips and nothing else
    await expect(h.rows(page).getByRole('switch')).toHaveCount(0);
    const reads = productReads(stub);
    await soldOutChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    await hiddenChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Veggie Burger']);
    expect(stub.writes()).toHaveLength(0);
    expect(productReads(stub)).toBe(reads);
  });

  test('a Branch-scoped manager gets the same read-only strip', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { permissions: ['menu.view', 'menu.manage'], allBranches: false });
    await expect(soldOutChip(page, 1)).toBeVisible();
    await expect(h.rows(page).getByRole('switch')).toHaveCount(0);
    await soldOutChip(page, 1).click();
    expect(await h.rowNames(page)).toEqual(['Double Smash']);
    expect(stub.writes()).toHaveLength(0);
  });
});

test.describe('unknown, loading and failed states', () => {
  test('no counts while the list is loading; they return with the loaded list', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect(strip(page)).toBeVisible();
    const loading = stub.hold('GET', /\/products$/);
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByText(msg('en', 'menu.products.loading'))).toBeVisible();
    await expect(strip(page)).toHaveCount(0); // unknown while loading: not "0", not the previous scope's numbers
    loading.release();
    await expect.poll(() => h.rowNames(page)).toHaveLength(4);
    await expect(soldOutChip(page, 1)).toBeVisible();
  });

  test('a failed refresh over loaded rows hides the counts instead of showing stale ones, and Retry brings them back', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await expect(soldOutChip(page, 1)).toBeVisible();
    const write = stub.hold('PATCH', availabilityPath(6));
    await h.availabilitySwitch(page, 'Cola').click(); // a write that will be confirmed ...
    await expect.poll(() => write.parked.length).toBe(1);
    stub.fail('GET', /\/products$/); // ... whose list refresh then fails
    write.release();
    await expect(h.alerts(page).filter({ hasText: 'Temporarily unavailable' }).first()).toBeVisible();
    await expect(strip(page)).toHaveCount(0); // the rows on screen may be older than the Backend: no count is claimed
    await expect(h.availabilitySwitch(page, 'Cola')).toHaveAttribute('aria-checked', 'false'); // confirmed state still shown

    stub.clearRules();
    await page.getByRole('button', { name: msg('en', 'common.retry') }).click();
    await expect(soldOutChip(page, 2)).toBeVisible(); // Double Smash + Cola, read back from the Backend
    await expect(hiddenChip(page, 1)).toBeVisible();
  });

  test('a failed first load shows no strip', async ({ page, context }) => {
    const stub = await h.openMenu(page, context, { wait: 'none' });
    stub.fail('GET', /\/products$/);
    await h.categoryButton(page, 'Burgers').click();
    await expect(page.getByRole('button', { name: msg('en', 'common.retry') })).toBeVisible();
    await expect(strip(page)).toHaveCount(0);
  });
});

test.describe('counts follow confirmed writes and never revert', () => {
  test('a confirmed write is counted at once, while the list refresh is still in flight and after it', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const refresh = stub.hold('GET', /\/products$/);
    await h.availabilitySwitch(page, 'Cola').click();
    await expect.poll(() => refresh.parked.length).toBeGreaterThan(0); // confirmed; the refresh is parked
    await expect(soldOutChip(page, 2)).toBeVisible();
    refresh.release();
    await expect(soldOutChip(page, 2)).toBeVisible();
    await expect(hiddenChip(page, 1)).toBeVisible();
  });

  test('a pending write changes nothing until it is confirmed; a failed one never does', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(6)); // Cola
    await h.availabilitySwitch(page, 'Cola').click();
    await expect.poll(() => slow.parked.length).toBe(1);
    await expect(h.row(page, 'Cola')).toContainText(msg('en', 'menu.products.updating'));
    await expect(soldOutChip(page, 1)).toBeVisible(); // still the confirmed count
    slow.release();
    await expect(soldOutChip(page, 2)).toBeVisible();

    stub.fail('PATCH', availabilityPath(2), { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' });
    await h.availabilitySwitch(page, 'Spicy Chicken Burger').click();
    await expect(h.row(page, 'Spicy Chicken Burger').getByRole('alert')).toBeVisible();
    await expect(soldOutChip(page, 2)).toBeVisible(); // the failed write was never counted
    expect(h.saved(pid(2)).availability).toBe('AVAILABLE');
  });

  test('making the last sold-out product available removes its chip; clearing every condition removes the strip', async ({ page, context }) => {
    await h.openMenu(page, context);
    await h.availabilitySwitch(page, 'Double Smash').click(); // the only sold-out product
    await expect(h.availabilitySwitch(page, 'Double Smash')).toHaveAttribute('aria-checked', 'true');
    await expect(strip(page).getByRole('button', { name: /sold out|نفد/ })).toHaveCount(0);
    await expect(hiddenChip(page, 1)).toBeVisible(); // hidden is independent and stays
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(soldOutChip(page, 1)).toBeVisible(); // and it can come back
    await h.availabilitySwitch(page, 'Cola').click();
    await expect(strip(page).getByRole('button', { name: /sold out|نفد/ })).toHaveCount(0);
  });

  test('marking a hidden product sold out counts it under both without changing its visibility', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    await h.availabilitySwitch(page, 'Veggie Burger').click();
    await expect(soldOutChip(page, 2)).toBeVisible();
    await expect(hiddenChip(page, 1)).toBeVisible();
    expect(availabilityPatches(stub).map((call) => call.body)).toEqual([{ availability: 'SOLD_OUT' }]);
    expect(h.saved(pid(3)).status).toBe('INACTIVE');
  });

  test('an older list response that arrives after a confirmation cannot revert the counts', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slowWrite = stub.hold('PATCH', availabilityPath(1)); // Classic Burger
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect.poll(() => slowWrite.parked.length).toBe(1);

    const lateList = stub.delayResponse('GET', /\/products$/); // read BEFORE the write is applied: Classic is "available"
    await h.categoryButton(page, 'Burgers').click();
    await expect.poll(() => lateList.parked.length).toBe(1);

    slowWrite.release();
    await expect.poll(() => availabilityPatches(stub)[0]?.answer?.status).toBe(200);
    lateList.release(); // the older answer arrives after the confirmation
    await expect(soldOutChip(page, 2)).toBeVisible(); // Double Smash + Classic
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toHaveAttribute('aria-checked', 'false');
    await page.waitForTimeout(500);
    await expect(soldOutChip(page, 2)).toBeVisible();
    await expect(hiddenChip(page, 1)).toBeVisible();
  });

  test('navigating while a write is pending keeps the 6A-2 lock, and the counts are those of the scope on screen', async ({ page, context }) => {
    const stub = await h.openMenu(page, context);
    const slow = stub.hold('PATCH', availabilityPath(1));
    await h.availabilitySwitch(page, 'Classic Burger').click();
    await expect.poll(() => slow.parked.length).toBe(1);
    await h.categoryButton(page, 'Drinks').click();
    await expect.poll(() => h.rowNames(page)).toHaveLength(3);
    await expect(strip(page)).toHaveCount(0); // Drinks: nothing to act on
    await h.categoryButton(page, 'Burgers').click();
    await expect(h.availabilitySwitch(page, 'Classic Burger')).toBeDisabled(); // still locked
    await expect(soldOutChip(page, 1)).toBeVisible(); // the unconfirmed write is not counted yet
    slow.release();
    await expect(soldOutChip(page, 2)).toBeVisible();
    expect(availabilityPatches(stub)).toHaveLength(1);
  });
});

/* ---------------------------------------------------------------- responsive layouts and touch targets */

const VIEWPORTS = [
  ['320', { width: 320, height: 640 }],
  ['390', { width: 390, height: 844 }],
  ['768', { width: 768, height: 1024 }],
  ['1365', { width: 1365, height: 900 }],
];

/** 105 sold-out and 12 hidden products: three-digit counts and the longest chip text. */
const withManyProducts = (stub) => {
  for (let index = 0; index < 105; index += 1) {
    stub.state.products.push(makeProduct({ n: 200 + index, categoryId: ID.catBurgers, name: `Sold out item ${index}`, price: '10.00', availability: 'SOLD_OUT', order: 20 + index }));
  }
  for (let index = 0; index < 12; index += 1) {
    stub.state.products.push(makeProduct({ n: 400 + index, categoryId: ID.catDrinks, name: `Hidden item ${index}`, price: '10.00', status: 'INACTIVE', order: 20 + index }));
  }
};

for (const [vpName, viewport] of VIEWPORTS) {
  for (const [locale, dir] of [['en', 'ltr'], ['ar', 'rtl']]) {
    test.describe(`strip layout, ${locale.toUpperCase()} ${dir.toUpperCase()} at ${vpName}px`, () => {
      test.use({ viewport });

      test('stays inside the viewport with large counts, and does not push the page sideways', async ({ page, context }) => {
        await h.openMenu(page, context, { locale, before: withManyProducts });
        await expect(page.locator('html')).toHaveAttribute('dir', dir);
        await expect(soldOutChip(page, 106, locale)).toBeVisible(); // 105 + Double Smash
        await expect(hiddenChip(page, 13, locale)).toBeVisible(); // 12 + Veggie
        const box = await strip(page).boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(-1);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
        for (const chip of [soldOutChip(page, 106, locale), hiddenChip(page, 13, locale)]) {
          const chipBox = await chip.boundingBox();
          expect(chipBox.x).toBeGreaterThanOrEqual(-1);
          expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(viewport.width + 1);
        }
        expect(await h.noOverflow(page)).toBe(true);
        const at = await strip(page).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
        await h.shot(page, `daily-operations-${locale}-${vpName}`, { fullPage: true, clip: { x: 0, y: Math.max(0, at - 60), width: viewport.width, height: 360 } });
      });

      test('read-only layout is the same and still has no mutation control', async ({ page, context }) => {
        await h.openMenu(page, context, { locale, permissions: VIEW_ONLY, before: withManyProducts });
        await expect(soldOutChip(page, 106, locale)).toBeVisible();
        await expect(strip(page).getByRole('button')).toHaveCount(2);
        expect(await h.noOverflow(page)).toBe(true);
      });

      if (viewport.width < 1024) {
        test('each chip is a practical 44px touch target', async ({ page, context }) => {
          await h.openMenu(page, context, { locale });
          for (const chip of [soldOutChip(page, 1, locale), hiddenChip(page, 1, locale)]) {
            await chip.scrollIntoViewIfNeeded();
            const { width, height } = await chip.boundingBox();
            expect(height, 'chip height').toBeGreaterThanOrEqual(43.5);
            expect(width, 'chip width').toBeGreaterThanOrEqual(43.5);
          }
        });
      }
    });
  }
}
