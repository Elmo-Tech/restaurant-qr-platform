/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Unified WhatsApp management: routing vs verified tracking, the primary number, Branch overrides and reset, the real
// connection status, permissions, Arabic / RTL and phones.
const { test } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers.cjs');
const { expect, msg, PRIMARY, NILE, ALEX, NEW_PRIMARY, MAADI, ZAMALEK, NILE_ID } = h;

test.afterEach(async () => { await h.stopStub(); });

const dialog = (page) => page.getByRole('dialog');
const primaryStatus = (page) => page.locator('[data-testid="wa-primary-status"]');
async function shot(page, name) {
  const dir = process.env.WA_SHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
}

test('explains routing vs verified tracking and shows the primary, inherited, same-number and distinct numbers', async ({ page, context }) => {
  await h.open(page, context);
  await expect(page.getByRole('heading', { level: 1, name: msg('en', 'waMgmt.title') })).toBeVisible();
  await expect(page.locator('[data-testid="wa-explain-routing"]')).toContainText(msg('en', 'waMgmt.explain.routing.title'));
  await expect(page.locator('[data-testid="wa-explain-tracking"]')).toContainText(msg('en', 'waMgmt.explain.tracking.title'));
  await expect(page.locator('[data-testid="wa-explain-today"]')).toHaveText(msg('en', 'waMgmt.explain.today'));

  await expect(page.locator('[data-testid="wa-primary-number"]')).toContainText(PRIMARY);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));

  const maadi = h.rowOf(page, MAADI);
  await expect(maadi).toHaveAttribute('data-routing', 'INHERITED');
  await expect(maadi).toHaveAttribute('data-tracking', 'VERIFIED');
  await expect(maadi.locator('[data-testid="wa-branch-routing"]')).toHaveText(msg('en', 'waMgmt.routing.inherited'));
  const zamalek = h.rowOf(page, ZAMALEK);
  await expect(zamalek).toHaveAttribute('data-routing', 'CUSTOM_SAME');
  await expect(zamalek).toHaveAttribute('data-tracking', 'VERIFIED');
  const nile = h.rowOf(page, NILE_ID);
  await expect(nile).toHaveAttribute('data-routing', 'CUSTOM');
  await expect(nile).toHaveAttribute('data-tracking', 'ROUTING_ONLY');
  await expect(nile.locator('[data-testid="wa-branch-number"]')).toContainText(NILE);
  await expect(nile.locator('[data-testid="wa-branch-help"]')).toHaveText(msg('en', 'waMgmt.tracking.help.routingOnly'));
  await expect(page.locator('[data-testid="wa-summary"]')).toContainText(msg('en', 'waMgmt.summary.routingOnly.one', { count: 1 }));
  await expect(page.locator('[data-testid="wa-summary"]')).toContainText(msg('en', 'waMgmt.summary.inheriting.one', { count: 1 }));
  await shot(page, 'en-desktop-verified');
});

test('the same number is NOT verified just because it is the same: it follows the real connection', async ({ page, context }) => {
  await h.open(page, context, { connection: 'not-linked' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  for (const id of [MAADI, ZAMALEK]) {
    await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
    await expect(h.rowOf(page, id).locator('[data-testid="wa-branch-help"]'))
      .toHaveText(msg('en', 'waMgmt.tracking.help.sameNotVerified', { status: msg('en', 'waMgmt.status.notLinked') }));
  }
  await expect(h.rowOf(page, NILE_ID)).toHaveAttribute('data-tracking', 'ROUTING_ONLY');
  await shot(page, 'en-desktop-not-linked');
});

test('a connection read that fails is "status unavailable", never "not linked"', async ({ page, context }) => {
  await h.open(page, context, { connection: 'unavailable' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.unavailable'));
  await expect(page.locator('[data-testid="wa-primary-help"]')).toHaveText(msg('en', 'waMgmt.status.help.unavailable'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
});

test('ordering off: nothing is called verified, even though the device may be linked', async ({ page, context }) => {
  await h.open(page, context, { ordering: false, connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.orderingOff'));
  await expect(page.locator('[data-testid="wa-primary-help"]')).toHaveText(msg('en', 'waMgmt.status.help.orderingOff'));
  for (const id of [MAADI, ZAMALEK]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  await expect(h.rowOf(page, NILE_ID)).toHaveAttribute('data-tracking', 'ROUTING_ONLY');
});

test('not in the package: status says so, the pairing card is absent', async ({ page, context }) => {
  await h.open(page, context, { features: { WHATSAPP_ORDERING: false } });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notEntitled'));
  await expect(page.locator('[data-testid="wa-connection"]')).toHaveCount(0);
});

test('changing the primary number: explicit confirmation names the inheriting branches and the linked device, then saves only whatsapp', async ({ page, context }) => {
  const state = await h.open(page, context);
  await page.locator('[data-testid="wa-primary-edit"]').click();
  const panel = dialog(page);
  await expect(panel).toBeVisible();
  await panel.locator('#wa-primary-number').fill(NEW_PRIMARY);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.save') }).click();
  const confirm = panel.locator('[data-testid="wa-primary-confirm"]');
  await expect(confirm).toContainText(msg('en', 'waMgmt.primary.dialog.fromTo', { from: PRIMARY, to: NEW_PRIMARY }));
  await expect(confirm).toContainText(msg('en', 'waMgmt.primary.dialog.followers.one', { count: 1 }));
  await expect(confirm).toContainText(msg('en', 'waMgmt.primary.dialog.relink'));
  expect(state.contactPatches).toEqual([]); // nothing is saved before the second, explicit action
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.confirm') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.primary.dialog.saved'))).toBeVisible();
  expect(state.contactPatches).toEqual([{ whatsapp: NEW_PRIMARY }]);
  await expect(page.locator('[data-testid="wa-primary-number"]')).toContainText(NEW_PRIMARY);
  // The inheriting Branch follows the new number; a Branch that typed the OLD number keeps it as its own.
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
  await expect(h.rowOf(page, ZAMALEK).locator('[data-testid="wa-branch-number"]')).toContainText(PRIMARY);
  await expect(h.rowOf(page, ZAMALEK)).toHaveAttribute('data-tracking', 'ROUTING_ONLY');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-primary-edit"]')).toBeFocused();
});

test('removing the primary number says WhatsApp ordering will switch off, and does so only after confirmation', async ({ page, context }) => {
  const state = await h.open(page, context);
  await page.locator('[data-testid="wa-primary-edit"]').click();
  const panel = dialog(page);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.clear') }).click();
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.save') }).click();
  await expect(panel.locator('[data-testid="wa-primary-confirm"]')).toContainText(msg('en', 'waMgmt.primary.dialog.clearBody'));
  expect(state.contactPatches).toEqual([]);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.confirm') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.primary.dialog.cleared'))).toBeVisible();
  expect(state.contactPatches).toEqual([{ whatsapp: null }]);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.noNumber'));
});

test('a primary number that fails validation is refused before any request', async ({ page, context }) => {
  const state = await h.open(page, context);
  await page.locator('[data-testid="wa-primary-edit"]').click();
  await dialog(page).locator('#wa-primary-number').fill('12');
  await dialog(page).getByRole('button', { name: msg('en', 'waMgmt.primary.dialog.save') }).click();
  await expect(dialog(page).getByText(msg('en', 'contact.error.whatsapp'))).toBeVisible();
  expect(state.contactPatches).toEqual([]);
});

test('Escape closes the primary dialog and returns focus to its button', async ({ page, context }) => {
  await h.open(page, context);
  const edit = page.locator('[data-testid="wa-primary-edit"]');
  await edit.click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(edit).toBeFocused();
});

test('setting a distinct Branch number: pair-bound confirmation, a partial PATCH, and the row becomes routing-only', async ({ page, context }) => {
  const state = await h.open(page, context);
  await page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`).click();
  const panel = dialog(page);
  await panel.locator('#wa-branch-number').fill(ALEX);
  await expect(panel.locator('[data-testid="wa-branch-routing-only"]')).toHaveText(msg('en', 'waMgmt.branch.dialog.routingOnly'));
  await panel.getByRole('button', { name: msg('en', 'waMgmt.branch.dialog.save') }).click();
  await expect(panel.locator('[data-testid="wa-branch-confirm"]')).toContainText(
    msg('en', 'branches.form.whatsappConfirmBody', { from: PRIMARY, to: ALEX }));
  expect(state.patches).toEqual([]);
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.branch.dialog.saved'))).toBeVisible();
  // Only the WhatsApp fields travel: no name, timezone, phone or address is rewritten.
  expect(state.patches).toEqual([{ id: MAADI, body: { whatsappNumber: ALEX, confirmedWhatsappDestination: { currentNumber: PRIMARY, nextNumber: ALEX } } }]);
  const row = h.rowOf(page, MAADI);
  await expect(row).toHaveAttribute('data-routing', 'CUSTOM');
  await expect(row).toHaveAttribute('data-tracking', 'ROUTING_ONLY');
  await expect(row.locator('[data-testid="wa-branch-number"]')).toContainText(ALEX);
  await expect(page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`)).toBeFocused();
});

test('resetting a Branch to inherit sends null with the exact pair and the row is inherited and verified again', async ({ page, context }) => {
  const state = await h.open(page, context);
  await page.locator(`[data-testid="wa-branch-reset-${NILE_ID}"]`).click();
  const panel = dialog(page);
  await expect(panel.locator('[data-testid="wa-branch-effective"]')).toContainText(PRIMARY);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.branch.reset') }).click();
  await expect(panel.locator('[data-testid="wa-branch-confirm"]')).toContainText(
    msg('en', 'branches.form.whatsappConfirmBody', { from: NILE, to: PRIMARY }));
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.branch.dialog.resetDone'))).toBeVisible();
  expect(state.patches).toEqual([{ id: NILE_ID, body: { whatsappNumber: null, confirmedWhatsappDestination: { currentNumber: NILE, nextNumber: PRIMARY } } }]);
  const row = h.rowOf(page, NILE_ID);
  await expect(row).toHaveAttribute('data-routing', 'INHERITED');
  await expect(row).toHaveAttribute('data-tracking', 'VERIFIED');
  await expect(page.locator(`[data-testid="wa-branch-reset-${NILE_ID}"]`)).toHaveCount(0);
});

test('a Backend 409 replaces the pending pair with its own and nothing is re-sent automatically', async ({ page, context }) => {
  const state = await h.open(page, context);
  state.conflictOnce = { currentNumber: PRIMARY, nextNumber: ALEX };
  await page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`).click();
  const panel = dialog(page);
  await panel.locator('#wa-branch-number').fill(ALEX);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.branch.dialog.save') }).click();
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(panel.getByText(msg('en', 'branches.form.whatsappConfirmChanged'))).toBeVisible();
  expect(state.patches).toHaveLength(1);
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.branch.dialog.saved'))).toBeVisible();
  expect(state.patches).toHaveLength(2);
});

test('a refused Branch change (403) shows the reason and changes nothing', async ({ page, context }) => {
  const state = await h.open(page, context);
  state.forbidBranchPatch = true;
  await page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`).click();
  const panel = dialog(page);
  await panel.locator('#wa-branch-number').fill(ALEX);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.branch.dialog.save') }).click();
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(panel.getByText(msg('en', 'waMgmt.branch.dialog.forbidden'))).toBeVisible();
  await panel.getByRole('button', { name: msg('en', 'common.cancel') }).click();
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-routing', 'INHERITED');
});

test('a Branch-scoped manager sees where orders go but has no edit, reset, primary or pairing controls', async ({ page, context }) => {
  const state = await h.open(page, context, { permissions: h.BRANCH_MANAGER, allBranches: false });
  await expect(page.locator('[data-testid="wa-read-only"]')).toHaveText(msg('en', 'waMgmt.branches.readOnly'));
  await expect(h.rowOf(page, NILE_ID).locator('[data-testid="wa-branch-number"]')).toContainText(NILE);
  await expect(page.locator('[data-testid^="wa-branch-edit-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="wa-branch-reset-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-primary-edit"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-connection"]')).toHaveCount(0);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
  // Same-number rows are not called verified when the member cannot see the connection.
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  expect(state.connectionReads).toBe(0);
});

test('the entry links on Ordering and Branches open the unified screen', async ({ page, context }) => {
  await h.open(page, context, { path: '/settings/ordering', wait: 'none' });
  const link = page.locator('[data-testid="ordering-whatsapp-management-link"]');
  await expect(link).toHaveAttribute('href', `${h.BASE}/settings/whatsapp`);
  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: msg('en', 'waMgmt.title') })).toBeVisible();
  await page.goto(`${h.BASE}/settings/branches`);
  await expect(page.locator('[data-testid="branches-whatsapp-management-link"]')).toHaveAttribute('href', `${h.BASE}/settings/whatsapp`);
});

test('Arabic RTL on a phone: Arabic copy, LTR numbers, no horizontal scroll, 44px actions', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await h.open(page, context, { locale: 'ar' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: msg('ar', 'waMgmt.title') })).toBeVisible();
  await expect(page.locator('[data-testid="wa-explain-today"]')).toHaveText(msg('ar', 'waMgmt.explain.today'));
  const nile = h.rowOf(page, NILE_ID);
  await expect(nile.locator('[data-testid="wa-branch-help"]')).toHaveText(msg('ar', 'waMgmt.tracking.help.routingOnly'));
  expect(await nile.locator('[data-testid="wa-branch-number"] bdi').getAttribute('dir')).toBe('ltr');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  for (const button of await page.locator('[data-testid^="wa-branch-edit-"], [data-testid^="wa-branch-reset-"], [data-testid="wa-primary-edit"]').all()) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(44);
  }
  await shot(page, 'ar-mobile');
  await page.locator(`[data-testid="wa-branch-edit-${NILE_ID}"]`).click();
  await expect(dialog(page).getByText(msg('ar', 'waMgmt.branch.dialog.label'))).toBeVisible();
  await shot(page, 'ar-mobile-branch-dialog');
});

test('English on a phone: stacked cards without horizontal scroll', async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await h.open(page, context);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await shot(page, 'en-mobile');
});

test('Arabic desktop', async ({ page, context }) => {
  await h.open(page, context, { locale: 'ar', connection: 'not-linked' });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(primaryStatus(page)).toHaveText(msg('ar', 'waMgmt.status.notLinked'));
  await shot(page, 'ar-desktop-not-linked');
});

test('the branches list failing shows an error with a retry, not an empty list', async ({ page, context }) => {
  // Every read fails until the test says otherwise (the number of reads Next's dev server makes on mount varies).
  const state = await h.open(page, context, { failBranches: 1000, wait: 'none' });
  await expect(page.getByText(msg('en', 'waMgmt.branches.loadFailed'))).toBeVisible();
  await expect(page.getByText(msg('en', 'waMgmt.branches.empty'))).toHaveCount(0);
  state.failBranches = 0;
  await page.getByRole('button', { name: msg('en', 'waMgmt.branches.retry') }).click();
  await expect(page.locator('[data-testid="wa-branch-list"]')).toBeVisible();
});
