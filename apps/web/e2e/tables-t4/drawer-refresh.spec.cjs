/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Browser-only fixture (stub API); the Backend is not involved. An "external" change is made by editing the
// stub's order status directly, as another staff member's action would.
const { test, expect } = require('@playwright/test');
const { createStub, RESTAURANT_ID, FULL_PERMISSIONS } = require('../tables-t1/stub-api.cjs');
const { crowd } = require('../tables-t2/fixture.cjs');

const L = {
  en: { card: (n) => `Table ${n}`, view: 'View session', served: 'Mark served', updated: /^Updated \S/, stale: /^Not up to date · last updated \S/, retry: 'Retry', closeBtn: 'Close session', dialog: 'Close this session?', width: 1920 },
  ar: { card: (n) => `طاولة ${n}`, view: 'عرض الجلسة', served: 'تحديد كمُقدَّم', updated: /^آخر تحديث \S/, stale: /^غير محدّثة · آخر تحديث \S/, retry: 'إعادة المحاولة', closeBtn: 'إغلاق الجلسة', dialog: 'إغلاق هذه الجلسة؟', width: 360 },
};
const detail = (page) => page.locator('[aria-labelledby="session-drawer-title"]');
const updated = (page) => detail(page).getByTestId('session-drawer-updated');
const mainReads = (stub) => stub.reads(/table-sessions\/session-main$/).length;
const order = (stub) => stub.state.sessions.find((s) => s.id === 'session-main').rounds[0].order;

async function visibility(page, value) {
  await page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
}
const backToVisible = async (page) => { await visibility(page, 'hidden'); await visibility(page, 'visible'); };

async function setup(page, context, locale, status) {
  const stub = createStub({ permissions: [...FULL_PERMISSIONS, 'orders.markServed'] });
  crowd(stub);
  order(stub).status = status;
  await stub.listen(Number(process.env.K2_API_PORT));
  await page.setViewportSize({ width: L[locale].width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(`/staff/restaurants/${RESTAURANT_ID}/tables`);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.getByRole('article', { name: L[locale].card('1'), exact: true }).getByRole('button', { name: L[locale].view }).click();
  await expect(detail(page).getByRole('heading', { name: L[locale].card('1') })).toBeVisible();
  await expect(updated(page)).toHaveText(L[locale].updated);
  return stub;
}
const activeLabel = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '');

for (const locale of ['en', 'ar']) {
  const l = L[locale];

  test(`[${locale}] an external order change shows in the open drawer without reopening it`, async ({ page, context }) => {
    const stub = await setup(page, context, locale, 'ACCEPTED');
    try {
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(0);
      await expect(detail(page).getByRole('link', { name: locale === 'ar' ? 'عرض تفاصيل الطلب' : 'View order details' })).toHaveCount(0);
      await expect(detail(page).getByRole('button', { name: l.served })).toHaveCount(0);
      const focusBefore = await activeLabel(page);
      const reads = mainReads(stub);
      order(stub).status = 'READY';
      await backToVisible(page);
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1);
      await expect(detail(page).getByRole('button', { name: l.served })).toBeEnabled();
      expect(mainReads(stub)).toBe(reads + 1);
      expect(await activeLabel(page)).toBe(focusBefore);
      await expect(updated(page)).toHaveText(l.updated);
      // Not a live region: a refresh must never be announced.
      expect(await updated(page).evaluate((el) => el.closest('[aria-live], [role="status"], [role="alert"]') !== null)).toBe(false);
      expect(stub.mutations()).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });

  test(`[${locale}] a refresh never disrupts an open confirmation dialog`, async ({ page, context }) => {
    const stub = await setup(page, context, locale, 'ACCEPTED');
    try {
      await detail(page).getByRole('button', { name: l.closeBtn }).click();
      const dialog = page.getByRole('dialog', { name: l.dialog });
      await expect(dialog).toBeVisible();
      const focusBefore = await activeLabel(page);
      const reads = mainReads(stub);
      order(stub).status = 'READY';
      await backToVisible(page);
      await page.waitForTimeout(700);
      expect(mainReads(stub)).toBe(reads);
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      expect(await activeLabel(page)).toBe(focusBefore);
      // Closing the dialog lets the next refresh through.
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await backToVisible(page);
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1);
      expect(mainReads(stub)).toBe(reads + 1);
      expect(stub.mutations()).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });

  test(`[${locale}] a refresh during a held mutation issues no second read and does not re-enable the action`, async ({ page, context }) => {
    const stub = await setup(page, context, locale, 'READY');
    try {
      const action = detail(page).getByRole('button', { name: l.served });
      await expect(action).toBeEnabled();
      stub.hold('mutation');
      await action.click();
      await expect.poll(() => stub.parkedCount('mutation')).toBe(1);
      const reads = mainReads(stub);
      await backToVisible(page);
      await backToVisible(page);
      await page.waitForTimeout(700);
      expect(mainReads(stub)).toBe(reads);
      if (await action.count()) await expect(action).toBeDisabled();
      expect(stub.mutations()).toHaveLength(1);
      stub.release('mutation');
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(0);
      await expect(detail(page).getByRole('button', { name: l.served })).toHaveCount(0);
      expect(mainReads(stub)).toBe(reads + 1); // only the write's own reconcile read
      expect(stub.mutations()).toHaveLength(1);
    } finally {
      stub.release('mutation');
      await stub.close();
    }
  });

  test(`[${locale}] a failed refresh keeps the detail, disables actions and recovers on Retry`, async ({ page, context }) => {
    const stub = await setup(page, context, locale, 'READY');
    try {
      const action = detail(page).getByRole('button', { name: l.served });
      const link = detail(page).getByRole('link', { name: locale === 'ar' ? 'عرض تفاصيل الطلب' : 'View order details' });
      await expect(action).toBeEnabled();
      await expect(link).toBeVisible();
      stub.state.fail.detail = true;
      await backToVisible(page);
      await expect(updated(page)).toHaveText(l.stale);
      await expect(detail(page).getByRole('button', { name: l.retry })).toBeVisible();
      await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1); // last detail stays
      await expect(action).toBeDisabled();
      await expect(link).toHaveCount(0);
      await expect(detail(page).getByRole('button', { name: l.closeBtn })).toBeDisabled();
      expect(stub.mutations()).toHaveLength(0);
      stub.state.fail.detail = false;
      await detail(page).getByRole('button', { name: l.retry }).click();
      await expect(action).toBeEnabled();
      await expect(link).toBeVisible();
      await expect(updated(page)).toHaveText(l.updated);
      await expect(detail(page).getByRole('button', { name: l.retry })).toHaveCount(0);
      expect(stub.mutations()).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });
}

test('the open drawer polls on its own timer, without any visibility event', async ({ page, context }) => {
  const stub = await setup(page, context, 'en', 'ACCEPTED');
  try {
    await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(0);
    const reads = mainReads(stub);
    order(stub).status = 'READY';
    // The poll interval is 15s; allow one full interval plus the read.
    await expect(detail(page).locator('[data-ready-order="true"]')).toHaveCount(1, { timeout: 25_000 });
    expect(mainReads(stub)).toBeGreaterThan(reads);
    expect(stub.mutations()).toHaveLength(0);
  } finally {
    await stub.close();
  }
});
