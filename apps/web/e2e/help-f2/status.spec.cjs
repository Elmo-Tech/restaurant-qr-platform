/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2 stabilization: an INACTIVE or SUSPENDED Restaurant. Every Staff page except the Dashboard (and the account page)
// answers "not operational", so the assistant states that restriction, and offers only the Dashboard.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const STATES = [['INACTIVE', 'inactive', 'غير مفعّل'], ['SUSPENDED', 'suspended', 'موقوف']];
const QUESTIONS = [
  ['how do I add a product', 'products.add'],
  ['download my qr code', 'qr.restaurant'],
  ['add a branch', 'branches.add'],
  ['upgrade my subscription', 'subscription.upgrade'],
  ['enable whatsapp ordering', 'whatsapp.ordering'],
];

for (const [status, word, arWord] of STATES) {
  test.describe(`${status} restaurant`, () => {
    test('the real pages are closed, the launcher is still there, and the header says why', async ({ page, context }) => {
      await h.open(page, context, { path: '/menu', restaurant: { status } });
      // The premise: the page itself refuses.
      await expect(page.getByText(new RegExp(`currently ${word} and not operational`)).first()).toBeVisible();
      await expect(h.launcher(page)).toBeVisible();
      const panel = await h.openPanel(page);
      await expect(panel.locator(`[data-help-restaurant-status="${status}"]`)).toContainText(msg('en', `help.status.${status}`));
      await expect(panel.getByText(msg('en', 'help.scope.all'))).toBeVisible();
    });

    test('every answer states the actual restriction once and offers no closed page', async ({ page, context }) => {
      await h.open(page, context, { path: '/menu', restaurant: { status } });
      const panel = await h.openPanel(page);
      for (const [question, id] of QUESTIONS) {
        await h.ask(panel, question);
        const answer = h.answerOf(panel, id).last();
        await expect(answer).toBeVisible();
        await expect(answer.locator('[data-help-note]')).toHaveCount(1);
        await expect(answer.locator('[data-help-note="warning"]')).toContainText(`currently ${word} and not operational`);
        await expect(answer.locator('[data-help-note="warning"]')).toContainText('Contact your Restaurant owner');
        await expect(answer.locator('a[data-help-action]')).toHaveCount(0);
        await expect(answer.locator('[data-help-unavailable]')).toHaveCount(0);
        // The how-to explanation itself is still there.
        expect((await answer.locator('p').count())).toBeGreaterThanOrEqual(2);
      }
    });

    test('the Dashboard remains offered where an answer points to it, and it opens', async ({ page, context }) => {
      await h.open(page, context, { path: '/menu', restaurant: { status } });
      const panel = await h.openPanel(page);
      await h.ask(panel, 'where do whatsapp orders go');
      const answer = h.answerOf(panel, 'whatsapp.where');
      await expect(answer).toBeVisible();
      const links = answer.locator('a[data-help-action]');
      await expect(links).toHaveCount(1);
      await expect(links.first()).toHaveAttribute('href', h.BASE);
      await links.first().click();
      await expect(page).toHaveURL(new RegExp(`${h.BASE}$`));
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test('Arabic: the restriction and the badge are in Arabic, in RTL', async ({ page, context }) => {
      await h.open(page, context, { path: '/subscription', locale: 'ar', restaurant: { status } });
      const panel = await h.openPanel(page, 'ar');
      await expect(panel).toHaveCSS('direction', 'rtl');
      await expect(panel.locator(`[data-help-restaurant-status="${status}"]`)).toContainText(msg('ar', `help.status.${status}`));
      await h.ask(panel, 'اضافة منتج جديد');
      const answer = h.answerOf(panel, 'products.add');
      await expect(answer.locator('[data-help-note="warning"]')).toContainText(`${arWord} حاليًا وغير قيد التشغيل`);
      await expect(answer.locator('[data-help-note="warning"]')).toContainText('تواصل مع مالك المطعم');
      await expect(answer.locator('a[data-help-action]')).toHaveCount(0);
    });

    test('it replaces permission / package notes: a restricted member is told the restaurant is the reason', async ({ page, context }) => {
      await h.open(page, context, { path: '/menu', permissions: ['menu.view'], allBranches: false, restaurant: { status }, features: { WHATSAPP_ORDERING: false } });
      const panel = await h.openPanel(page);
      await h.ask(panel, 'branch whatsapp number');
      const answer = h.answerOf(panel, 'whatsapp.branch-number');
      await expect(answer.locator('[data-help-note]')).toHaveCount(1);
      await expect(answer.locator('[data-help-note="warning"]')).toContainText('not operational');
      await expect(answer).not.toContainText('not included in your package');
    });

    test('phone 360px: the badge and the notes fit, targets stay 44px, nothing overflows', async ({ page, context }) => {
      await page.setViewportSize({ width: 360, height: 700 });
      await h.open(page, context, { path: '/menu', restaurant: { status } });
      const panel = await h.openPanel(page);
      await h.inViewport(page, panel.locator(`[data-help-restaurant-status="${status}"]`), 'status badge');
      await h.ask(panel, 'how do I add a product');
      await expect(h.answerOf(panel, 'products.add')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      const small = await panel.evaluate((root) => [...root.querySelectorAll('a[href], button, input')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => { const box = el.getBoundingClientRect(); return { name: (el.getAttribute('aria-label') || el.innerText || el.tagName).trim().slice(0, 30), h: box.height }; })
        .filter((item) => item.h < 43.5));
      expect(small).toEqual([]);
      if (status === 'SUSPENDED') await h.shot(page, 'f2-suspended-phone-360');
    });
  });
}

test('suggestions for a non-operational restaurant are still offered, and each one answers', async ({ page, context }) => {
  await h.open(page, context, { path: '/menu', restaurant: { status: 'SUSPENDED' } });
  const panel = await h.openPanel(page);
  expect(await panel.locator('[data-help-tray] [data-help-question]').count()).toBe(4);
  await panel.locator('[data-help-tray] [data-help-question]').first().click();
  await expect(panel.locator('[data-help-answer] [data-help-note="warning"]')).toContainText('not operational');
});

test('an ACTIVE restaurant shows no status badge and keeps all its links', async ({ page, context }) => {
  await h.open(page, context, { path: '/menu' });
  const panel = await h.openPanel(page);
  await expect(panel.locator('[data-help-restaurant-status]')).toHaveCount(0);
  await h.ask(panel, 'how do I add a product');
  await expect(h.answerOf(panel, 'products.add').locator('a[data-help-action]')).toHaveCount(2);
});
