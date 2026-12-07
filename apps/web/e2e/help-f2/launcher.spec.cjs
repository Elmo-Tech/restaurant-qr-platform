/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2: the floating launcher and the dialog's keyboard, focus and dismiss behaviour.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

test('the launcher is on the page, named, closed, and opens a named modal dialog with the welcome', async ({ page, context }) => {
  await h.open(page, context);
  const launcher = h.launcher(page);
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveAccessibleName(msg('en', 'help.launcher'));
  await expect(launcher).toHaveAttribute('aria-expanded', 'false');
  await expect(launcher).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const panel = await h.openPanel(page);
  await expect(panel).toHaveAttribute('aria-modal', 'true');
  await expect(panel.getByRole('heading', { level: 2, name: msg('en', 'help.title') })).toBeVisible();
  await expect(panel.getByText(msg('en', 'help.welcome'))).toBeVisible();
  await expect(panel.getByText(msg('en', 'help.readOnlyNote'))).toBeVisible();
  await expect(launcher).toHaveAttribute('aria-expanded', 'true');
});

test('focus moves into the dialog on open and Tab / Shift+Tab never leave it', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await expect.poll(() => page.evaluate(() => document.activeElement?.matches('[data-help-panel]'))).toBe(true);

  const inside = () => page.evaluate(() => document.activeElement?.closest('[data-help-panel]') !== null);
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('Tab');
    expect(await inside(), `Tab ${step}`).toBe(true);
  }
  for (let step = 0; step < 40; step += 1) {
    await page.keyboard.press('Shift+Tab');
    expect(await inside(), `Shift+Tab ${step}`).toBe(true);
  }
  // From the very start, Shift+Tab wraps to the last control (the Ask button), not out to the page behind.
  await page.evaluate(() => document.querySelector('[data-help-panel]').focus());
  await page.keyboard.press('Shift+Tab');
  await expect(panel.getByRole('button', { name: msg('en', 'help.send'), exact: true })).toBeFocused();
});

test('Escape closes it and focus returns to the launcher', async ({ page, context }) => {
  await h.open(page, context);
  await h.openPanel(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(h.launcher(page)).toBeFocused();
  await expect(h.launcher(page)).toHaveAttribute('aria-expanded', 'false');
});

test('Escape also works while typing in the search box', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.searchInput(panel).fill('half a question');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(h.launcher(page)).toBeFocused();
});

test('the close button and a click on the backdrop dismiss it, each returning focus', async ({ page, context }) => {
  await h.open(page, context);
  let panel = await h.openPanel(page);
  await panel.getByRole('button', { name: msg('en', 'help.close') }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(h.launcher(page)).toBeFocused();

  panel = await h.openPanel(page);
  await page.mouse.click(5, 5);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(h.launcher(page)).toBeFocused();
});

test('keyboard only: Enter on the launcher opens it, Enter on a suggestion answers, Escape closes', async ({ page, context }) => {
  await h.open(page, context);
  await h.launcher(page).focus();
  await expect(async () => {
    await page.keyboard.press('Enter');
    await expect(h.dialog(page)).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 90_000 });
  const first = h.dialog(page).locator('[data-help-tray] [data-help-question]').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(h.dialog(page).locator('[data-help-answer]')).toHaveCount(1);
  // Focus is still on a control inside the dialog, so a keyboard user is never dropped onto the page behind it.
  expect(await page.evaluate(() => document.activeElement?.closest('[data-help-panel]') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the page behind does not scroll while it is open, and scrolls again after', async ({ page, context }) => {
  await h.open(page, context);
  await h.openPanel(page);
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
});

test('the conversation survives closing and reopening, and "Start over" clears it', async ({ page, context }) => {
  await h.open(page, context);
  let panel = await h.openPanel(page);
  await h.ask(panel, 'add a product');
  await expect(h.answerOf(panel, 'products.add')).toBeVisible();
  await page.keyboard.press('Escape');
  panel = await h.openPanel(page);
  await expect(h.answerOf(panel, 'products.add')).toBeVisible();
  await panel.getByRole('button', { name: msg('en', 'help.startOver') }).click();
  await expect(panel.locator('[data-help-answer]')).toHaveCount(0);
  await expect(h.searchInput(panel)).toBeFocused();
});
