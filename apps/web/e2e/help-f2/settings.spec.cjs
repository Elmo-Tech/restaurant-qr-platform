/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2 stabilization: the assistant describes the Restaurant's CURRENT settings. After a successful contact or
// ordering-settings save the shell re-reads the Membership (the existing router.refresh()), so the next answer is
// correct without a full page reload. No polling and no new endpoint: the stub only counts what the page itself asks.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const marker = (page) => page.evaluate(() => { window.__f2NoReload = 'kept'; });
const stillSamePage = async (page) => expect(await page.evaluate(() => window.__f2NoReload), 'the page must not have been reloaded').toBe('kept');

/** Closes the dialog, then asks again until `check` holds (the refreshed Membership arrives asynchronously). */
async function askUntil(page, question, id, check, locale = 'en') {
  await expect(async () => {
    await closePanel(page);
    const panel = await h.openPanel(page, locale);
    await h.ask(panel, question);
    await check(h.answerOf(panel, id).last());
    // A failed check throws; the next round starts from a fresh dialog, because the refreshed Membership arrives asynchronously.
  }).toPass({ timeout: 45_000, intervals: [400, 800, 1500] });
}

async function closePanel(page) {
  if (await h.dialog(page).isVisible()) { await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); }
}

test('a saved WhatsApp number is reflected in the very next answer, without a reload', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/profile' });
  await marker(page);

  // Before: no number, so the answer warns.
  let panel = await h.openPanel(page);
  await h.ask(panel, 'enable whatsapp ordering');
  await expect(h.answerOf(panel, 'whatsapp.ordering').locator('[data-help-note="warning"]')).toContainText('no WhatsApp number yet');
  await page.keyboard.press('Escape');

  // Save a number in the contact card.
  const stub = h.current();
  const readsBefore = stub.reads(/auth\/me/).length;
  await page.locator('#contact-whatsapp').fill('01012345678');
  await page.getByRole('button', { name: msg('en', 'contact.save') }).click();
  await expect(page.getByText(msg('en', 'contact.saved')).first()).toBeVisible();
  expect(stub.writes().map((call) => `${call.method} ${call.path.replace(/[0-9a-f-]{36}/, ':id')}`)).toContain('PATCH /api/v1/restaurants/:id/contact');
  // The shell asked for the Membership again (the existing refresh), once for this save.
  await expect.poll(() => stub.reads(/auth\/me/).length).toBeGreaterThan(readsBefore);

  // After: the warning is gone, and the page was never reloaded.
  await askUntil(page, 'enable whatsapp ordering', 'whatsapp.ordering', async (answer) => {
    await expect(answer.locator('[data-help-note="info"]')).toContainText('currently off');
    await expect(answer.locator('[data-help-note="warning"]')).toHaveCount(0);
  });
  await stillSamePage(page);
  await closePanel(page);

  // No polling: with the page idle nothing asks for the Membership again.
  const settled = stub.reads(/auth\/me/).length;
  await page.waitForTimeout(3000);
  expect(stub.reads(/auth\/me/).length).toBe(settled);
});

test('a failed contact save changes nothing: no refresh, and the answer stays as it was', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/profile' });
  const stub = h.current();
  stub.fail('PATCH', /\/contact$/, { status: 500, code: 'INTERNAL_ERROR', message: 'Boom' });
  await page.waitForLoadState('networkidle');
  const readsBefore = stub.reads(/auth\/me/).length;
  await page.locator('#contact-whatsapp').fill('01012345678');
  await page.getByRole('button', { name: msg('en', 'contact.save') }).click();
  await expect(page.getByRole('alert').filter({ hasText: /\S/ }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect(stub.reads(/auth\/me/).length).toBe(readsBefore);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'enable whatsapp ordering');
  await expect(h.answerOf(panel, 'whatsapp.ordering').locator('[data-help-note="warning"]')).toContainText('no WhatsApp number yet');
});

test('switching order types is reflected in the next answer, without a reload', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/ordering' });
  await marker(page);

  let panel = await h.openPanel(page);
  await h.ask(panel, 'switch pickup delivery table ordering on or off');
  await expect(h.answerOf(panel, 'orders.types').locator('[data-help-note="info"]')).toContainText('pickup on, delivery on, table ordering on');
  await page.keyboard.press('Escape');

  const stub = h.current();
  const readsBefore = stub.reads(/auth\/me/).length;
  await page.getByRole('switch', { name: msg('en', 'settings.ordering.pickup') }).click();
  await expect(page.getByRole('switch', { name: msg('en', 'settings.ordering.pickup') })).toHaveAttribute('aria-checked', 'false');
  expect(stub.writes().map((call) => call.path.replace(/[0-9a-f-]{36}/, ':id'))).toContain('/api/v1/restaurants/:id/ordering-options');
  await expect.poll(() => stub.reads(/auth\/me/).length).toBeGreaterThan(readsBefore);

  await askUntil(page, 'switch pickup delivery table ordering on or off', 'orders.types', async (answer) => {
    await expect(answer.locator('[data-help-note="info"]')).toContainText('pickup off, delivery on, table ordering on');
  });
  await stillSamePage(page);
  await closePanel(page);

  // WhatsApp ordering too, then the table channel: each save is visible in the next answer.
  await page.getByRole('switch', { name: msg('en', 'settings.ordering.table') }).click();
  await expect(page.getByRole('switch', { name: msg('en', 'settings.ordering.table') })).toHaveAttribute('aria-checked', 'false');
  await askUntil(page, 'table ordering off view only', 'qr.table-view-only', async (answer) => {
    await expect(answer.locator('[data-help-note="warning"]')).toContainText('currently off');
  });
  await stillSamePage(page);
});

test('the Arabic UI sees the same fresh settings, in Arabic', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/ordering', locale: 'ar' });
  await marker(page);
  await page.getByRole('switch', { name: msg('ar', 'settings.ordering.delivery') }).click();
  await expect(page.getByRole('switch', { name: msg('ar', 'settings.ordering.delivery') })).toHaveAttribute('aria-checked', 'false');
  await askUntil(page, 'تشغيل التوصيل والاستلام', 'orders.types', async (answer) => {
    await expect(answer.locator('[data-help-note="info"]')).toContainText('التوصيل متوقف');
  }, 'ar');
  await stillSamePage(page);
});

test('the fresh settings survive moving to another settings page by an in-app link', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/profile' });
  await marker(page);
  await page.locator('#contact-whatsapp').fill('01012345678');
  await page.getByRole('button', { name: msg('en', 'contact.save') }).click();
  await expect(page.getByText(msg('en', 'contact.saved')).first()).toBeVisible();
  // Follow the assistant's own button to the ordering page (a client-side navigation).
  const panel = await h.openPanel(page);
  await h.ask(panel, 'enable whatsapp ordering');
  await panel.locator('[data-help-answer="whatsapp.ordering"] a[data-help-action="ordering"]').first().click();
  await expect(page).toHaveURL(new RegExp(`${h.BASE}/settings/ordering$`));
  await stillSamePage(page);
  // The ordering page itself no longer asks for the missing number, and the assistant agrees.
  await expect(page.getByText(msg('en', 'settings.ordering.whatsappNeedsNumber'))).toHaveCount(0);
  await askUntil(page, 'enable whatsapp ordering', 'whatsapp.ordering', async (answer) => {
    await expect(answer.locator('[data-help-note="warning"]')).toHaveCount(0);
  });
});
