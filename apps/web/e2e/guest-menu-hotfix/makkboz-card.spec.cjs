/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
const { test, expect } = require('@playwright/test');
const { ARIA, VIDEO, openMakkboz, expectEventually } = require('./helpers.cjs');

/**
 * Makkboz full-card interaction: the whole interactive card opens the product sheet (blank areas, photo and price
 * included) through the ONE existing title button, while the favourite, "+" and stepper keep their own behaviour.
 * Sold-out and browse-only dishes stay inert. Cards and list, with and without photos, Arabic and English, both
 * appearances.
 */

/** Counts how many product sheets were created, and how many units sit in the persisted cart. */
async function instrument(page) {
  await page.evaluate(() => {
    window.__sheetsCreated = 0;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1 && (node.matches('[role="dialog"]') || node.querySelector('[role="dialog"]'))) window.__sheetsCreated++;
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const sheetsCreated = (page) => page.evaluate(() => window.__sheetsCreated);
const cartUnits = (page) => page.evaluate(() => {
  let units = 0;
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith('qr-cart:')) continue;
    for (const line of JSON.parse(localStorage.getItem(key) || '[]')) units += line.quantity;
  }
  return units;
});

// The sticky header would cover a card scrolled to the top edge: centre it before aiming at its blank areas.
const centre = (locator) => locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
const cardOf = (page, name) => page.locator('article.m-card').filter({ hasText: name }).first();

/** Page coordinates of points inside a card that belong to no control: padding, description, price, gaps. */
async function blankPoints(card) {
  return card.evaluate((article) => {
    const box = (el) => el.getBoundingClientRect();
    const a = box(article);
    const points = {};
    const visible = (el) => el && box(el).width > 0 && box(el).height > 0;
    points.cornerStart = [a.left + 6, a.top + 6];
    points.cornerEnd = [a.right - 6, a.bottom - 6];
    const price = article.querySelector('.m-card-price');
    if (visible(price)) { const p = box(price); points.price = [p.left + p.width / 2, p.top + p.height / 2]; }
    const desc = article.querySelector('.m-card-desc');
    if (visible(desc)) { const d = box(desc); points.description = [d.left + d.width / 2, d.top + d.height / 2]; }
    const photo = article.querySelector('.m-card-photo');
    if (visible(photo)) { const p = box(photo); points.photo = [p.left + p.width / 2, p.top + p.height / 2]; }
    const footer = article.querySelector('.m-card-footer');
    const add = article.querySelector('.m-add, .m-stepper');
    if (visible(footer) && visible(price) && visible(add)) {
      const p = box(price); const b = box(add);
      const [left, right] = p.right < b.left ? [p.right, b.left] : [b.right, p.left];
      if (right - left > 8) points.footerGap = [(left + right) / 2, p.top + p.height / 2];
    }
    const title = article.querySelector('.m-card-title');
    if (visible(title)) { const t = box(title); points.titleRowBlank = [t.left + t.width / 2, t.bottom - 2]; }
    return points;
  });
}

const MATRIX = [];
for (const view of ['CARDS', 'LIST']) {
  for (const photos of [false, true]) {
    for (const lang of ['ar', 'en']) MATRIX.push({ view, photos, lang, appearance: lang === 'ar' ? 'light' : 'dark' });
  }
}

for (const { view, photos, lang, appearance } of MATRIX) {
  const label = `${view.toLowerCase()} ${photos ? 'with' : 'without'} photos ${lang} ${appearance}`;
  test(`full card opens the sheet: ${label}`, async ({ page, context, baseURL }) => {
    const v = VIDEO[lang];
    await openMakkboz(page, context, baseURL, { lang, appearance, view, flags: photos ? ['video', 'photos'] : ['video'] });
    await instrument(page);
    // No nested buttons anywhere in a card, and at most one opener.
    await expect(page.locator('article.m-card button button')).toHaveCount(0);
    for (const article of await page.locator('article.m-card').all()) {
      expect(await article.locator('.m-card-open').count()).toBeLessThanOrEqual(1);
    }
    let opened = 0;
    // The product that needs a choice, the plain quick-add product and the long-description product.
    for (const name of [v.cordon, v.plain, v.long, v.sized]) {
      const card = cardOf(page, name);
      await centre(card);
      const points = await blankPoints(card);
      expect(Object.keys(points).length, `${name}: points found`).toBeGreaterThanOrEqual(4);
      for (const [where, [x, y]] of Object.entries(points)) {
        const under = await page.evaluate(([px, py]) => {
          const el = document.elementFromPoint(px, py);
          return el ? { open: !!el.closest('.m-card-open'), control: !!el.closest('.m-fav, .m-add, .m-stepper'), cursor: getComputedStyle(el).cursor } : null;
        }, [x, y]);
        expect(under, `${name} @ ${where}`).not.toBeNull();
        expect(under.control, `${name} @ ${where}: lands on a control`).toBe(false);
        expect(under.open, `${name} @ ${where}: blank area is not the opener`).toBe(true);
        expect(under.cursor, `${name} @ ${where}: cursor`).toBe('pointer');
        const cartBefore = await cartUnits(page);
        const sheetsBefore = await sheetsCreated(page);
        await page.mouse.click(x, y);
        const dialog = page.getByRole('dialog');
        await expect(dialog, `${name} @ ${where}: opened`).toBeVisible();
        await expect(dialog.getByRole('heading', { level: 2, name })).toBeVisible();
        expect(await sheetsCreated(page) - sheetsBefore, `${name} @ ${where}: exactly one sheet`).toBe(1);
        await expect(page.getByRole('dialog')).toHaveCount(1);
        expect(await cartUnits(page), `${name} @ ${where}: nothing added`).toBe(cartBefore);
        opened++;
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        // Focus returns to the one opener of that card.
        await expect(card.locator('.m-card-open')).toBeFocused();
      }
    }
    expect(opened).toBeGreaterThan(12);
  });
}

for (const view of ['CARDS', 'LIST']) {
  for (const photos of [false, true]) {
    test(`nested controls stay independent: ${view.toLowerCase()} ${photos ? 'with' : 'without'} photos`, async ({ page, context, baseURL }) => {
      const lang = 'en';
      const v = VIDEO[lang];
      await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view, flags: photos ? ['video', 'photos'] : ['video'] });
      await instrument(page);
      const dialog = page.getByRole('dialog');

      // Favourite: toggles, never opens, adds nothing.
      const cordon = cardOf(page, v.cordon);
      const fav = cordon.locator('.m-fav');
      await centre(fav);
      await expectEventually(async () => { await fav.click(); return (await fav.getAttribute('aria-pressed')) === 'true'; });
      await expect(dialog).toHaveCount(0);
      expect(await sheetsCreated(page)).toBe(0);
      expect(await cartUnits(page)).toBe(0);

      // "+" on a dish that needs a choice: opens exactly one sheet, adds nothing.
      await cordon.getByRole('button', { name: ARIA[lang].add(v.cordon), exact: true }).click();
      await expect(dialog).toBeVisible();
      expect(await sheetsCreated(page)).toBe(1);
      expect(await cartUnits(page)).toBe(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // Quick add on a plain dish adds exactly one unit and opens nothing; the stepper then counts up and down.
      const plain = cardOf(page, v.plain);
      await centre(plain);
      await plain.getByRole('button', { name: ARIA[lang].add(v.plain), exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(await cartUnits(page)).toBe(1);
      await plain.getByRole('button', { name: ARIA[lang].more(v.plain), exact: true }).click();
      expect(await cartUnits(page)).toBe(2);
      await plain.getByRole('button', { name: ARIA[lang].less(v.plain), exact: true }).click();
      expect(await cartUnits(page)).toBe(1);
      await expect(dialog).toHaveCount(0);
      // Clicking the card body of an in-cart dish opens the sheet and still does not add.
      const box = await plain.locator('.m-card-price').boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(dialog).toBeVisible();
      expect(await cartUnits(page)).toBe(1);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      expect(await sheetsCreated(page)).toBe(2);

      // Decrementing at one removes the line without opening anything.
      await plain.getByRole('button', { name: ARIA[lang].remove(v.plain), exact: true }).click();
      expect(await cartUnits(page)).toBe(0);
      await expect(dialog).toHaveCount(0);
    });
  }
}

test('sold-out dishes stay inert: no opener, no pointer cursor, no sheet, favourite still works', async ({ page, context, baseURL }) => {
  for (const [lang, view] of [['en', 'CARDS'], ['ar', 'LIST']]) {
    const v = VIDEO[lang];
    await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view, flags: ['video', 'photos'] });
    await instrument(page);
    const card = cardOf(page, v.soldOut);
    await centre(card);
    await expect(card.locator('.m-card-open')).toHaveCount(0);
    await expect(card.locator('.m-add, .m-stepper')).toHaveCount(0);
    const points = await blankPoints(card);
    for (const [where, [x, y]] of Object.entries(points)) {
      const cursor = await page.evaluate(([px, py]) => getComputedStyle(document.elementFromPoint(px, py)).cursor, [x, y]);
      expect(cursor, `${where}`).not.toBe('pointer');
      await page.mouse.click(x, y);
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await sheetsCreated(page)).toBe(0);
    expect(await cartUnits(page)).toBe(0);
    const fav = card.locator('.m-fav');
    await expectEventually(async () => { await fav.click(); return (await fav.getAttribute('aria-pressed')) === 'true'; });
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
});

test('browse-only menu (ordering off): nothing opens, nothing is clickable', async ({ page, context, baseURL }) => {
  const v = VIDEO.en;
  await openMakkboz(page, context, baseURL, { lang: 'en', appearance: 'light', view: 'CARDS', flags: ['video', 'browse'] });
  await instrument(page);
  const card = cardOf(page, v.cordon);
  await expect(card.locator('.m-card-open')).toHaveCount(0);
  await expect(card.locator('.m-add, .m-stepper')).toHaveCount(0);
  const points = await blankPoints(card);
  for (const [, [x, y]] of Object.entries(points)) await page.mouse.click(x, y);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await sheetsCreated(page)).toBe(0);
});

for (const view of ['CARDS', 'LIST']) {
  test(`keyboard: one tab stop opens the card, Enter and Space both work, focus returns, ring wraps the card (${view.toLowerCase()})`, async ({ page, context, baseURL }) => {
    const lang = 'en';
    const v = VIDEO[lang];
    await openMakkboz(page, context, baseURL, { lang, appearance: 'light', view });
    const card = cardOf(page, v.cordon);
    const opener = card.locator('.m-card-open');
    await expect(opener).toHaveCount(1);
    // The opener is a real, named button (the title); the card itself is not a second tab stop.
    expect(await opener.evaluate((el) => el.tagName)).toBe('BUTTON');
    expect(await card.evaluate((el) => el.getAttribute('tabindex'))).toBeNull();
    for (const key of ['Enter', 'Space']) {
      await expectEventually(async () => { await opener.focus(); return opener.evaluate((el) => el === document.activeElement); });
      await page.keyboard.press(key);
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
    }
    // Keyboard focus draws a visible ring around the whole card, not only around the title text.
    await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
    await expect(opener).toBeFocused();
    const ring = await card.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: parseFloat(cs.outlineWidth), style: cs.outlineStyle };
    });
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThanOrEqual(2);
    // Tab stops inside the card: favourite, opener (title) and "+" -- one each, and no hidden extra button.
    const order = await card.evaluate((el) => Array.from(el.querySelectorAll('button')).filter((b) => b.tabIndex >= 0).map((b) => b.getAttribute('aria-label') || b.className));
    expect(order.length).toBe(3);
  });
}
