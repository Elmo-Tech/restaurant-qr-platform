/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// U1 stabilization regressions: a connection is VERIFIED only for the CURRENT primary number, the status follows pairing
// writes / provider changes / primary-number changes without duplicate requests, a failed or late Branch reload is shown
// as stale (never as current), and a member whose authority changed sees nothing they may no longer see.
// The Backend is the in-spec fake of helpers.cjs: UI evidence only, not evidence about a real device or provider.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg, MAADI, ZAMALEK, NILE_ID, NEW_PRIMARY, PRIMARY } = h;

test.afterEach(async () => { await h.stopStub(); });

const primaryStatus = (page) => page.locator('[data-testid="wa-primary-status"]');
const cardStatus = (page) => page.locator('#whatsapp-connection [role="status"]').first();
const refreshStatus = (page) => page.locator('[data-testid="wa-refresh-status"]');
const trackingOf = (page, id) => h.rowOf(page, id).getAttribute('data-tracking');
const OTHER_PRIMARY = '+201555000111';

test('wrong-number response: a connected device for another number is never "verified" anywhere on the screen', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  // The provider now reports a device that belongs to somebody else's number.
  state.deviceNumber = h.digits('+201112223344');
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.numberMismatch'));
  await expect(page.locator('[data-testid="wa-primary-help"]')).toHaveText(msg('en', 'waMgmt.status.help.numberMismatch'));
  for (const id of [MAADI, ZAMALEK]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  // The pairing card reads the same answer and does not claim the number is verified either.
  await expect(cardStatus(page)).not.toHaveText(/number verified/);
});

test('a connected answer that names no number cannot verify the number on screen', async ({ page, context }) => {
  await h.open(page, context, { connection: 'verified-unnamed' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.numberMismatch'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
});

test('after the primary number changes, the device linked to the OLD number is not verified for the new one', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  // The device stays linked to the old number (the fake keeps answering connected + old number).
  await h.changePrimary(page, NEW_PRIMARY);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.numberMismatch'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  expect(state.deviceNumber).toBe(h.digits(PRIMARY));
});

test('a stale verified answer that arrives after the primary number changed is dropped', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  // A re-read starts (answer: verified for the old number) and is held on the wire ...
  const gate = h.newGate();
  state.holdConnection = gate;
  await refreshStatus(page).click();
  await expect.poll(() => state.holdConnection).toBeNull();
  // ... the number changes meanwhile; the Backend now says "not linked" for the new number ...
  state.connection = 'not-linked';
  await h.changePrimary(page, NEW_PRIMARY);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  // ... and the held, older answer is delivered last: it must not bring "verified" back.
  gate.release();
  await page.waitForTimeout(500);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  for (const id of [MAADI, ZAMALEK, NILE_ID]) expect(await trackingOf(page, id)).not.toBe('VERIFIED');
});

test('disconnected device: a refresh moves the screen from verified to not linked, for every same-number Branch', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'VERIFIED');
  state.connection = 'not-linked'; // the device was unlinked from the phone
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  for (const id of [MAADI, ZAMALEK]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
});

test('disconnected device: a visible screen notices on its own within the bounded polling window', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified', clock: true });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  const readsBefore = state.connectionReads;
  state.connection = 'not-linked';
  // Inside the window nothing is requested ...
  await page.clock.fastForward(15_000);
  await page.waitForTimeout(300);
  expect(state.connectionReads).toBe(readsBefore);
  // ... once it has passed, exactly one read answers (the pairing card and this screen share it).
  await page.clock.fastForward(20_000);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  expect(state.connectionReads - readsBefore).toBeGreaterThanOrEqual(1);
  expect(state.connectionReads - readsBefore).toBeLessThanOrEqual(2);
});

test('a pairing write holds the status as unknown, then exactly one shared read settles it', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'not-linked' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notLinked'));
  state.holdConnect = h.newGate();
  const readsBefore = state.connectionReads;
  await page.locator('#whatsapp-connection').getByRole('button', { name: 'Generate pairing QR' }).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.pairing'));
  await expect(page.locator('[data-testid="wa-primary-help"]')).toHaveText(msg('en', 'waMgmt.status.help.pairing'));
  expect(state.connectCalls).toBe(1);
  expect(state.connectionReads).toBe(readsBefore); // nothing is read while the write runs
  state.holdConnect.release(); // the device pairs: the Backend now answers "connected" for the current number
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'VERIFIED');
  expect(state.connectionReads - readsBefore).toBe(1); // the card and this screen shared one request
});

test('failed reload after a primary change: the list is shown as stale with a retry, never as current, and edits wait', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'VERIFIED');
  state.failBranches = 1;
  state.connection = 'not-linked';
  await h.changePrimary(page, NEW_PRIMARY);
  const stale = page.locator('[data-testid="wa-branches-stale"]');
  await expect(stale).toContainText(msg('en', 'waMgmt.branches.reloadFailed'));
  // Nothing about any Branch is asserted, nothing is called verified, no summary claims a current state ...
  for (const id of [MAADI, ZAMALEK, NILE_ID]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'STALE');
  await expect(page.locator('[data-testid="wa-summary"]')).toHaveCount(0);
  // ... and an edit built on those numbers is not offered.
  await expect(page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`)).toBeDisabled();
  // Retry succeeds: the list is current again and follows the new primary number.
  await page.locator('[data-testid="wa-branches-retry"]').click();
  await expect(stale).toHaveCount(0);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  await expect(page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`)).toBeEnabled();
});

test('while the list reloads after a primary change it is labelled as refreshing, not current', async ({ page, context }) => {
  const state = await h.open(page, context);
  const gate = h.newGate();
  state.holdBranches = gate;
  await h.changePrimary(page, NEW_PRIMARY);
  await expect(page.locator('[data-testid="wa-branches-refreshing"]')).toContainText(msg('en', 'waMgmt.branches.refreshing'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'STALE');
  gate.release();
  await expect(page.locator('[data-testid="wa-branches-refreshing"]')).toHaveCount(0);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
});

test('late Branch response: an older list answered last never replaces the newer one', async ({ page, context }) => {
  const state = await h.open(page, context);
  // First change: its reload is held (the answer describes the first new number) ...
  const gate = h.newGate();
  state.holdBranches = gate;
  await h.changePrimary(page, NEW_PRIMARY);
  await page.locator('[data-testid="wa-branches-refreshing"]').waitFor();
  // ... a second change supersedes it and its reload answers at once ...
  await h.changePrimary(page, OTHER_PRIMARY);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(OTHER_PRIMARY);
  // ... and the first answer arrives last.
  gate.release();
  await page.waitForTimeout(500);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(OTHER_PRIMARY);
  await expect(h.rowOf(page, MAADI)).not.toHaveAttribute('data-tracking', 'STALE');
  await expect(page.locator('[data-testid="wa-primary-number"]')).toContainText(OTHER_PRIMARY);
});

test('permission change: when the Backend refuses the reads, nothing read earlier stays on screen', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'VERIFIED');
  // The member's authority is revoked: the Backend answers 403 to the connection and the Branch list.
  state.denyConnection = true;
  state.denyBranches = true;
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
  await expect(refreshStatus(page)).toHaveCount(0);
  // A reload of the page (new Membership) with the Branch list refused: no Branch row, no number, no summary.
  h.current().setAllBranches(false);
  h.current().setPermissions(h.BRANCH_MANAGER);
  await page.reload();
  await page.locator('[data-testid="wa-branches-denied"]').waitFor({ timeout: 25_000 });
  await expect(page.locator('[data-testid="wa-branch-list"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-summary"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="wa-branch-edit-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-primary-edit"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-connection"]')).toHaveCount(0);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
});

test('permission change: a member who can no longer read the connection never triggers a connection read', async ({ page, context }) => {
  const state = await h.open(page, context, { permissions: h.BRANCH_MANAGER, allBranches: false });
  await page.waitForTimeout(500);
  expect(state.connectionReads).toBe(0);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
  await expect(h.rowOf(page, MAADI)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
});

test('DEC-078 confirmation is unchanged: a Branch change still needs the exact pair, even after the primary changed', async ({ page, context }) => {
  const state = await h.open(page, context);
  await h.changePrimary(page, NEW_PRIMARY);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
  await page.locator(`[data-testid="wa-branch-edit-${MAADI}"]`).click();
  const panel = page.getByRole('dialog');
  await panel.locator('#wa-branch-number').fill(h.ALEX);
  await panel.getByRole('button', { name: msg('en', 'waMgmt.branch.dialog.save') }).click();
  await expect(panel.locator('[data-testid="wa-branch-confirm"]')).toContainText(
    msg('en', 'branches.form.whatsappConfirmBody', { from: NEW_PRIMARY, to: h.ALEX }));
  expect(state.patches).toEqual([]);
  await panel.getByRole('button', { name: msg('en', 'branches.form.whatsappConfirmSubmit') }).click();
  await expect(page.getByText(msg('en', 'waMgmt.branch.dialog.saved'))).toBeVisible();
  expect(state.patches).toEqual([{ id: MAADI, body: { whatsappNumber: h.ALEX, confirmedWhatsappDestination: { currentNumber: NEW_PRIMARY, nextNumber: h.ALEX } } }]);
});

// --- Shared connection read: an UNSUCCESSFUL read is as authoritative as a successful one ---------------------------------
// The pairing card and the management screen read through one shared request. When either one's read fails or is refused,
// the other must not keep showing the older "verified" answer that this read just contradicted.
const cardVerified = /Connected · number verified/;
const cardUnknown = 'Connection status unknown';
/** The card (alone) re-reads when the tab becomes visible again; the screen's own poll is not due yet. */
const cardReadsOnly = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('a FAILED read started by the pairing card also invalidates the management screen\'s verified state at once', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  await expect(cardStatus(page)).toHaveText(cardVerified);
  const readsBefore = state.connectionReads;
  state.connection = 'unavailable'; // the provider now answers 503
  await cardReadsOnly(page);
  await expect(cardStatus(page)).toHaveText(cardUnknown);
  // The screen never asked: it took the shared failure. Neither verified nor "not linked" -- unavailable.
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.unavailable'));
  for (const id of [MAADI, ZAMALEK]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  expect(state.connectionReads - readsBefore).toBe(1);
});

test('a REFUSED read started by the pairing card removes the connection from the management screen as well', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  const readsBefore = state.connectionReads;
  state.denyConnection = true; // authority revoked: 403
  await cardReadsOnly(page);
  await expect(cardStatus(page)).toHaveText(cardUnknown);
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
  await expect(refreshStatus(page)).toHaveCount(0);
  for (const id of [MAADI, ZAMALEK]) await expect(h.rowOf(page, id)).toHaveAttribute('data-tracking', 'SAME_NUMBER_NOT_VERIFIED');
  expect(state.connectionReads - readsBefore).toBe(1);
});

test('a failed or refused refresh started on the management screen invalidates the pairing card too, and a good read restores both', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified' });
  await expect(cardStatus(page)).toHaveText(cardVerified);
  // Failed (503): the card must not stay "connected".
  state.connection = 'unavailable';
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.unavailable'));
  await expect(cardStatus(page)).toHaveText(cardUnknown);
  // A later good answer is taken by both again.
  state.connection = 'verified';
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.verified'));
  await expect(cardStatus(page)).toHaveText(cardVerified);
  // Refused (403): both drop it.
  state.denyConnection = true;
  await refreshStatus(page).click();
  await expect(primaryStatus(page)).toHaveText(msg('en', 'waMgmt.status.notVisible'));
  await expect(cardStatus(page)).toHaveText(cardUnknown);
});

// --- Workspace identity includes the Membership's actual Branch scope -----------------------------------------------------
const scoped = (ids) => ids.map((id) => {
  const name = { [MAADI]: 'Maadi', [ZAMALEK]: 'Zamalek', [NILE_ID]: 'Nile Corniche' }[id];
  return { id, name, translations: [{ locale: 'en', name }], status: 'ACTIVE' };
});

test('Membership Branch scope: assigned Branches changing with every permission flag unchanged clears the old Branch data and reloads', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified', membership: { branches: scoped([MAADI, ZAMALEK, NILE_ID]) } });
  await expect(h.rowOf(page, NILE_ID)).toBeVisible();
  const readsBefore = state.branchListReads;
  // The assignment changed elsewhere: from now on the Membership names, and the Backend serves, only Maadi. Same role, same
  // permission bits, same Restaurant -- only the scope differs. The next server render delivers it (router.refresh after a save).
  state.branchScope = [MAADI];
  h.current().state.membership = { branches: scoped([MAADI]) };
  const gate = h.newGate();
  state.holdBranchesAll = gate;
  await h.submitPrimary(page, NEW_PRIMARY);
  // While the new scope's Branch list is still loading nothing read under the old scope is on screen: not as current, and
  // not as "refreshing" stale rows either (the screen started from an empty state).
  await expect(page.locator('[data-testid="wa-branch-list"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="wa-branches-refreshing"]')).toHaveCount(0);
  await expect(h.rowOf(page, NILE_ID)).toHaveCount(0);
  gate.release();
  state.holdBranchesAll = null;
  await expect(h.rowOf(page, MAADI)).toBeVisible();
  await expect(h.rowOf(page, ZAMALEK)).toHaveCount(0);
  await expect(h.rowOf(page, NILE_ID)).toHaveCount(0);
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
  // The save's own reload plus the reload of the re-keyed screen.
  expect(state.branchListReads - readsBefore).toBeGreaterThanOrEqual(2);
});

test('Membership Branch scope: an unchanged scope does not reset the screen (the save keeps its feedback and rows)', async ({ page, context }) => {
  const state = await h.open(page, context, { connection: 'verified', membership: { branches: scoped([MAADI, ZAMALEK, NILE_ID]) } });
  await h.changePrimary(page, NEW_PRIMARY); // waits for the toast: a remount would have dropped it
  await expect(h.rowOf(page, MAADI).locator('[data-testid="wa-branch-number"]')).toContainText(NEW_PRIMARY);
  expect(state.branchListReads).toBe(2); // the first read plus the save's reload, no extra read from a remount
});
