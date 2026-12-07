/* eslint-disable @typescript-eslint/no-require-imports -- The isolated runner resolves its Playwright tools via NODE_PATH (CommonJS only). */
const { test, expect } = require('@playwright/test');
const {
  prisma, assertDisposableDatabase, seedWorld, addStaff, counts, storedBranchNumber, RESTAURANT_NUMBER,
} = require('./fixture.cjs');

const BRANCH_NUMBER = '+201199999999';
const BRANCH_NATIONAL = '01199999999';
const API = () => process.env.WR_API_ORIGIN;
const STAFF_LOCALE_COOKIE = 'staff_ui_locale';

test.beforeAll(async () => { await assertDisposableDatabase(); });
test.afterAll(async () => { await prisma.$disconnect(); });

// ---------------------------------------------------------------------------------------------- Staff

async function login(page, staff) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(staff.email);
  await page.getByLabel('Password', { exact: true }).fill(staff.password);
  await Promise.all([
    page.waitForURL(url => url.pathname.startsWith('/staff')),
    page.getByRole('button', { name: 'Sign in', exact: true }).click(),
  ]);
}

async function openBranches(page, w, { arabic = false, context } = {}) {
  if (arabic) await context.addCookies([{ name: STAFF_LOCALE_COOKIE, value: 'ar', url: process.env.WR_WEB_ORIGIN }]);
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
}

const card = (page, branch) => page.locator('li', { has: page.getByTestId(`branch-whatsapp-${branch.id}`) });
const patchWait = (page, w, branch) => page.waitForResponse(r => r.request().method() === 'PATCH' &&
  r.url() === `${API()}/api/v1/restaurants/${w.restaurantId}/branches/${branch.id}`);

const noPatch = (page, w, branch) => {
  const seen = [];
  const listener = request => {
    if (request.method() === 'PATCH' && request.url().includes(branch.id)) seen.push(request.postDataJSON());
  };
  page.on('request', listener);
  return { seen, stop: () => page.off('request', listener) };
};

test('Staff sets, confirms, sees and resets a Branch WhatsApp number (English)', async ({ page }) => {
  const w = await seedWorld();
  await login(page, await addStaff(w, 'OWNER'));
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  const nile = w.branches.nile;
  const giza = w.branches.giza;

  // Both Branches start on the Restaurant number: visible effective number, no override, tracking possible.
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText(RESTAURANT_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText('Restaurant number');
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).not.toContainText('Not tracked');

  await card(page, nile).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(RESTAURANT_NUMBER);
  await expect(dialog.getByRole('button', { name: 'Use the restaurant number' })).toHaveCount(0);
  const field = dialog.getByRole('textbox', { name: /WhatsApp orders number/ });

  // An invalid number is refused in the field, and nothing is sent.
  const requests = noPatch(page, w, nile);
  await field.fill('123');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toContainText('Enter a valid WhatsApp number');
  expect(requests.seen).toEqual([]);

  // Same number as the Restaurant: effective destination unchanged => no confirmation, tracked like the primary.
  await field.fill('01012345678');
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText('Same as the restaurant number');
  await expect(dialog).not.toContainText('are not tracked');

  // A different number is normalized through the shared international field, labelled untracked and
  // NOT sent on the first Save: an explicit confirmation step comes first.
  await field.fill(BRANCH_NATIONAL);
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(BRANCH_NUMBER);
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText('Branch number');
  await expect(dialog).toContainText('are not tracked');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const confirm = dialog.getByTestId('branch-whatsapp-confirm');
  await expect(confirm).toContainText('Confirm the new WhatsApp destination');
  await expect(confirm).toContainText(BRANCH_NUMBER);
  await expect(confirm).toContainText(RESTAURANT_NUMBER);
  expect(requests.seen).toEqual([]);
  expect(await storedBranchNumber(nile)).toBeNull();
  // Editing the number withdraws the pending confirmation (it must be confirmed again for the new value).
  await field.fill('01299999999');
  await expect(confirm).toHaveCount(0);
  await field.fill(BRANCH_NATIONAL);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(confirm).toBeVisible();

  const saved = patchWait(page, w, nile);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  const response = await saved;
  expect(response.request().postDataJSON()).toMatchObject({
    whatsappNumber: BRANCH_NUMBER,
    confirmedWhatsappDestination: { currentNumber: RESTAURANT_NUMBER, nextNumber: BRANCH_NUMBER },
  });
  expect(response.status()).toBe(200);
  await expect(dialog).toHaveCount(0);
  requests.stop();

  // The card shows the effective number, its source, and that it is routed but not tracked.
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText(BRANCH_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText('Branch number');
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText('Not tracked');
  await expect(page.getByTestId(`branch-whatsapp-${giza.id}`)).toContainText(RESTAURANT_NUMBER);
  expect(await storedBranchNumber(nile)).toBe(BRANCH_NUMBER);
  expect(await storedBranchNumber(giza)).toBeNull();

  // Reset needs the same explicit confirmation, then sends an explicit null.
  await card(page, nile).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(field).toHaveValue(/^011\s?99999999$/);
  await dialog.getByRole('button', { name: 'Use the restaurant number' }).click();
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(RESTAURANT_NUMBER);
  const resetRequests = noPatch(page, w, nile);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog.getByTestId('branch-whatsapp-confirm')).toContainText(RESTAURANT_NUMBER);
  expect(resetRequests.seen).toEqual([]);
  expect(await storedBranchNumber(nile)).toBe(BRANCH_NUMBER);
  const cleared = patchWait(page, w, nile);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  expect((await cleared).request().postDataJSON()).toMatchObject({
    whatsappNumber: null,
    confirmedWhatsappDestination: { currentNumber: BRANCH_NUMBER, nextNumber: RESTAURANT_NUMBER },
  });
  resetRequests.stop();
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText(RESTAURANT_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).not.toContainText('Not tracked');
  expect(await storedBranchNumber(nile)).toBeNull();

  // Same number saved on the Branch: no confirmation, and it is labelled as the (trackable) restaurant number.
  await card(page, giza).getByRole('button', { name: 'Edit', exact: true }).click();
  await field.fill('01012345678');
  const same = patchWait(page, w, giza);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const sameResponse = await same;
  expect(sameResponse.status()).toBe(200);
  expect(sameResponse.request().postDataJSON().confirmedWhatsappDestination).toBeUndefined();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId(`branch-whatsapp-${giza.id}`)).toContainText('Same as the restaurant number');
  await expect(page.getByTestId(`branch-whatsapp-${giza.id}`)).not.toContainText('Not tracked');
  expect(await storedBranchNumber(giza)).toBe(RESTAURANT_NUMBER);

  // Saving unrelated Branch details never touches the number (an untouched field is not sent).
  await card(page, giza).getByRole('button', { name: 'Edit', exact: true }).click();
  const untouched = patchWait(page, w, giza);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  expect(Object.keys((await untouched).request().postDataJSON())).not.toContain('whatsappNumber');
});

test('Staff Branch settings are bilingual and right-to-left (Arabic), with the confirmation step', async ({ page, context }) => {
  const w = await seedWorld();
  await prisma.branch.update({ where: { id: w.branches.nile.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  await login(page, await addStaff(w, 'OWNER'));
  await openBranches(page, w, { arabic: true, context });
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const nile = page.getByTestId(`branch-whatsapp-${w.branches.nile.id}`);
  await expect(nile).toContainText('طلبات واتساب');
  await expect(nile).toContainText('رقم الفرع');
  await expect(nile).toContainText('بدون تتبع');
  // The number itself stays left-to-right inside the right-to-left page.
  await expect(nile.locator('bdi[dir="ltr"]')).toContainText(BRANCH_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.giza.id}`)).toContainText('رقم المطعم');

  await card(page, w.branches.nile).getByRole('button', { name: 'تعديل', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: /رقم واتساب للطلبات/ })).toBeVisible();
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText('طلبات هذا الفرع تذهب إلى');
  await dialog.getByRole('button', { name: 'استخدام رقم المطعم' }).click();
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText('رقم المطعم');
  await dialog.getByRole('button', { name: 'حفظ التغييرات' }).click();
  await expect(dialog.getByTestId('branch-whatsapp-confirm')).toContainText('أكّد وجهة واتساب الجديدة');
  expect(await storedBranchNumber(w.branches.nile)).toBe(BRANCH_NUMBER);
  const saved = patchWait(page, w, w.branches.nile);
  await dialog.getByRole('button', { name: 'تأكيد وحفظ' }).click();
  expect((await saved).request().postDataJSON()).toMatchObject({
    whatsappNumber: null,
    confirmedWhatsappDestination: { currentNumber: BRANCH_NUMBER, nextNumber: RESTAURANT_NUMBER },
  });
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toContainText('رقم المطعم');
});

test('Branch authority and Tenancy hold in the browser: all-branches managers only, others keep the rest', async ({ page, browser }) => {
  const w = await seedWorld();
  const other = await seedWorld();
  await prisma.branch.update({ where: { id: w.branches.nile.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  const scoped = await addStaff(w, 'MANAGER', { branchIds: [w.branches.nile.id] });
  const cashier = await addStaff(w, 'CASHIER');
  const outsider = await addStaff(other, 'OWNER');

  // A Branch-scoped manager sees only their Branch and its effective number, can edit its OTHER fields,
  // but is given no way to change the WhatsApp destination.
  await login(page, scoped);
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toContainText(BRANCH_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.giza.id}`)).toHaveCount(0);
  await card(page, w.branches.nile).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: /WhatsApp orders number/ })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Use the restaurant number' })).toHaveCount(0);
  await expect(dialog.getByTestId('branch-whatsapp-restricted')).toContainText('Only users with access to all branches');
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(BRANCH_NUMBER);
  await dialog.getByRole('textbox', { name: /Address/ }).fill('9 Corniche Road');
  const saved = patchWait(page, w, w.branches.nile);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  expect(Object.keys(response.request().postDataJSON())).not.toContain('whatsappNumber');
  expect((await response.json()).data).toMatchObject({ address: '9 Corniche Road', whatsappNumber: BRANCH_NUMBER });
  expect(await storedBranchNumber(w.branches.nile)).toBe(BRANCH_NUMBER);

  // The Backend enforces it independently of the UI: the same session is refused for any WhatsApp change.
  const cookies = await page.context().cookies();
  const header = cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const patch = (branch, data) => page.request.patch(`${API()}/api/v1/restaurants/${w.restaurantId}/branches/${branch.id}`, {
    headers: { cookie: header, origin: process.env.WR_WEB_ORIGIN }, data,
  });
  const pair = { currentNumber: BRANCH_NUMBER, nextNumber: '+201555555555' };
  for (const data of [{ whatsappNumber: '+201555555555', confirmedWhatsappDestination: pair }, { whatsappNumber: null, confirmedWhatsappDestination: { currentNumber: BRANCH_NUMBER, nextNumber: RESTAURANT_NUMBER } }]) {
    expect((await patch(w.branches.nile, data)).status()).toBe(403);
  }
  expect([403, 404]).toContain((await patch(w.branches.giza, { whatsappNumber: BRANCH_NUMBER, confirmedWhatsappDestination: { currentNumber: RESTAURANT_NUMBER, nextNumber: BRANCH_NUMBER } })).status());
  expect(await storedBranchNumber(w.branches.nile)).toBe(BRANCH_NUMBER);
  expect(await storedBranchNumber(w.branches.giza)).toBeNull();

  // Without branches.manage the number is visible but read-only.
  const readOnly = await browser.newContext();
  const readPage = await readOnly.newPage();
  await login(readPage, cashier);
  await readPage.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(readPage.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toContainText(BRANCH_NUMBER);
  await expect(readPage.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await readOnly.close();

  // An all-branches manager can change it (with confirmation).
  const wide = await addStaff(w, 'MANAGER');
  const wideContext = await browser.newContext();
  const widePage = await wideContext.newPage();
  await login(widePage, wide);
  await widePage.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await card(widePage, w.branches.giza).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(widePage.getByRole('dialog').getByRole('textbox', { name: /WhatsApp orders number/ })).toBeVisible();
  await wideContext.close();

  // Another Tenant's Owner never sees this Restaurant's numbers.
  const foreign = await browser.newContext();
  const foreignPage = await foreign.newPage();
  await login(foreignPage, outsider);
  await foreignPage.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(foreignPage.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toHaveCount(0);
  await expect(foreignPage.locator('body')).not.toContainText(BRANCH_NUMBER);
  await foreign.close();
});

// Deterministic stale-dialog regressions (DEC-078): every "other editor / fallback change" is a database write
// made at an exact point of the dialog flow, never a timing race.
const patchLog = (page, branch) => {
  const log = [];
  page.on('request', request => {
    if (request.method() === 'PATCH' && request.url().includes(branch.id)) log.push(request.postDataJSON());
  });
  return log;
};
const waitPatch = (page, w, branch, status) => page.waitForResponse(r => r.request().method() === 'PATCH' &&
  r.url() === `${API()}/api/v1/restaurants/${w.restaurantId}/branches/${branch.id}` && r.status() === status);

test('A 409 shows the Backend pair and one fresh confirmation saves it: concurrent editor, no loop', async ({ page }) => {
  const w = await seedWorld();
  await login(page, await addStaff(w, 'OWNER'));
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  const nile = w.branches.nile;
  const OTHER_EDITOR = '+966501234567';
  const log = patchLog(page, nile);

  await card(page, nile).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: /WhatsApp orders number/ }).fill(BRANCH_NATIONAL);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const confirm = dialog.getByTestId('branch-whatsapp-confirm');
  await expect(confirm).toContainText(RESTAURANT_NUMBER);
  await expect(confirm).not.toContainText('changed while you were editing');
  expect(log).toEqual([]);

  // Another editor gives this Branch its own number while the dialog is open.
  await prisma.branch.update({ where: { id: nile.id }, data: { whatsappNumber: OTHER_EDITOR } });
  const stale = waitPatch(page, w, nile, 409);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  await stale;
  // The stale confirmation was NOT applied; the dialog now shows the AUTHORITATIVE pair and asks again.
  await expect(confirm).toContainText('changed while you were editing');
  await expect(confirm).toContainText(OTHER_EDITOR);
  await expect(confirm).toContainText(BRANCH_NUMBER);
  await expect(confirm).not.toContainText(RESTAURANT_NUMBER);
  expect(await storedBranchNumber(nile)).toBe(OTHER_EDITOR);
  expect(log).toHaveLength(1);
  expect(log[0].confirmedWhatsappDestination).toEqual({ currentNumber: RESTAURANT_NUMBER, nextNumber: BRANCH_NUMBER });
  // Nothing is re-sent automatically.
  await page.waitForTimeout(500);
  expect(log).toHaveLength(1);

  // One fresh confirmation of the pair the Backend returned saves it.
  const saved = waitPatch(page, w, nile, 200);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  await saved;
  expect(log).toHaveLength(2);
  expect(log[1].confirmedWhatsappDestination).toEqual({ currentNumber: OTHER_EDITOR, nextNumber: BRANCH_NUMBER });
  await expect(dialog).toHaveCount(0);
  expect(await storedBranchNumber(nile)).toBe(BRANCH_NUMBER);
});

test('A change the form did not see (Backend 409 with no local prompt) is confirmed once, not looped', async ({ page }) => {
  const w = await seedWorld();
  await login(page, await addStaff(w, 'OWNER'));
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  const giza = w.branches.giza;
  const log = patchLog(page, giza);

  // The form believes Giza already uses the Restaurant number, so typing that number is "no change" locally...
  await card(page, giza).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox', { name: /WhatsApp orders number/ }).fill('01012345678');
  // ...but another editor has since given Giza its own number.
  await prisma.branch.update({ where: { id: giza.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  const refused = waitPatch(page, w, giza, 409);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await refused;
  const confirm = dialog.getByTestId('branch-whatsapp-confirm');
  await expect(confirm).toContainText('changed while you were editing');
  await expect(confirm).toContainText(BRANCH_NUMBER);
  await expect(confirm).toContainText(RESTAURANT_NUMBER);
  expect(log).toHaveLength(1);
  expect(log[0].confirmedWhatsappDestination).toBeUndefined();

  // Confirming the Backend's pair succeeds on the next request (this used to 409 forever).
  const saved = waitPatch(page, w, giza, 200);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  await saved;
  expect(log).toHaveLength(2);
  expect(log[1].confirmedWhatsappDestination).toEqual({ currentNumber: BRANCH_NUMBER, nextNumber: RESTAURANT_NUMBER });
  expect(await storedBranchNumber(giza)).toBe(RESTAURANT_NUMBER);
});

test('A stale Restaurant fallback invalidates a reset confirmation until the new pair is confirmed', async ({ page }) => {
  const w = await seedWorld();
  await prisma.branch.update({ where: { id: w.branches.nile.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  await login(page, await addStaff(w, 'OWNER'));
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  const nile = w.branches.nile;
  const NEW_PRIMARY = '+201666666666';
  const log = patchLog(page, nile);

  await card(page, nile).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Use the restaurant number' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const confirm = dialog.getByTestId('branch-whatsapp-confirm');
  await expect(confirm).toContainText(RESTAURANT_NUMBER);

  // The Restaurant primary number changes while the confirmation is on screen.
  await prisma.restaurant.update({ where: { id: w.restaurantId }, data: { whatsappNumber: NEW_PRIMARY } });
  const stale = waitPatch(page, w, nile, 409);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  await stale;
  await expect(confirm).toContainText('changed while you were editing');
  await expect(confirm).toContainText(NEW_PRIMARY);
  await expect(confirm).not.toContainText(RESTAURANT_NUMBER);
  expect(await storedBranchNumber(nile)).toBe(BRANCH_NUMBER);
  expect(log).toHaveLength(1);

  const saved = waitPatch(page, w, nile, 200);
  await dialog.getByRole('button', { name: 'Confirm and save' }).click();
  await saved;
  expect(log[1].confirmedWhatsappDestination).toEqual({ currentNumber: BRANCH_NUMBER, nextNumber: NEW_PRIMARY });
  expect(await storedBranchNumber(nile)).toBeNull();
});


// ---------------------------------------------------------------------------------------------- Guest

const ui = {
  en: { add: n => `Add ${n}`, view: /^View order,/, delivery: /^Delivery(?:\s|$)/, next: /^Continue/, name: 'Name', phone: 'Phone', address: 'Address', send: /^Send order on WhatsApp/ },
};

async function guestCart(page, w, { arabic = false } = {}) {
  await page.goto(`/q/${w.genericQr}${arabic ? '?lang=ar' : ''}`);
  await page.getByRole('button', { name: ui.en.add(w.product.name), exact: true }).click();
  await page.getByRole('button', { name: ui.en.view }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function guestDetails(dialog, { delivery = false } = {}) {
  if (delivery) await dialog.getByRole('button', { name: ui.en.delivery }).click();
  await dialog.getByRole('button', { name: ui.en.next }).click();
  if (delivery) {
    const zone = dialog.getByRole('radio', { name: /Zone/ });
    if (await zone.count()) await zone.first().check();
    await dialog.getByRole('textbox', { name: ui.en.address, exact: true }).fill('12 Nile Street');
  }
  await dialog.getByRole('textbox', { name: ui.en.name, exact: true }).fill('WR Guest');
  await dialog.getByRole('textbox', { name: ui.en.phone, exact: true }).fill('01012345678');
}

const waitWhatsapp = page => page.waitForResponse(r => r.request().method() === 'POST' &&
  r.url().endsWith('/whatsapp-order'), { timeout: 20_000 });
const target = data => { const url = new URL(data.whatsappUrl); return url.origin + url.pathname; };

test('Guest Pickup follows the selected Branch: override, fallback and reset; Delivery uses the Branch override', async ({ context, page }) => {
  // Even if the browser tries to open a chat, never send traffic to WhatsApp.
  await context.route('https://wa.me/**', route => route.abort());
  const w = await seedWorld({ zones: ['nile'] });
  await prisma.branch.update({ where: { id: w.branches.nile.id }, data: { whatsappNumber: BRANCH_NUMBER } });

  // Pickup at the Branch WITH an override.
  let dialog = await guestCart(page, w);
  await guestDetails(dialog);
  await dialog.getByRole('radio', { name: /Nile Branch/ }).check({ force: true });
  let pending = waitWhatsapp(page);
  await dialog.getByRole('button', { name: ui.en.send }).click();
  let response = await pending;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().branchId).toBe(w.branches.nile.id);
  let { data } = await response.json();
  expect(target(data)).toBe('https://wa.me/201199999999');
  expect(data.total).toBe('100.00');
  expect(data.routing).toEqual({ source: 'BRANCH', tracking: 'NOT_VERIFIABLE', trackingReason: 'DESTINATION_NOT_CONNECTED' });
  expect(data.message).not.toContain('Wayta-Ref:');
  await expect(dialog.getByRole('region', { name: 'Your order message' })).toContainText('Nile Branch');
  // Preparing the message is not receiving an order: the handoff tells the Guest to send it themselves.
  await expect(dialog).toContainText('Opening the chat alone does not place an order');
  expect(await counts(w)).toEqual({ orders: 0, receipts: 0, connections: 0 });

  // Pickup at the Branch WITHOUT one: the Restaurant number, same authoritative price.
  dialog = await guestCart(page, w);
  await guestDetails(dialog);
  await dialog.getByRole('radio', { name: /Giza Branch/ }).check({ force: true });
  pending = waitWhatsapp(page);
  await dialog.getByRole('button', { name: ui.en.send }).click();
  response = await pending;
  ({ data } = await response.json());
  expect(target(data)).toBe('https://wa.me/201012345678');
  expect(data.total).toBe('100.00');
  expect(data.routing.source).toBe('RESTAURANT');

  // Delivery from the (only) delivering Branch uses that Branch's number, with the Backend's fee.
  dialog = await guestCart(page, w);
  await guestDetails(dialog, { delivery: true });
  pending = waitWhatsapp(page);
  await dialog.getByRole('button', { name: ui.en.send }).click();
  response = await pending;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().fulfillment).toBe('DELIVERY');
  ({ data } = await response.json());
  expect(target(data)).toBe('https://wa.me/201199999999');
  expect(data.total).toBe('130.00');

  // Reset in the database (the Staff reset flow is covered above): the same Branch now falls back.
  await prisma.branch.update({ where: { id: w.branches.nile.id }, data: { whatsappNumber: null } });
  dialog = await guestCart(page, w);
  await guestDetails(dialog, { delivery: true });
  pending = waitWhatsapp(page);
  await dialog.getByRole('button', { name: ui.en.send }).click();
  ({ data } = await (await pending).json());
  expect(target(data)).toBe('https://wa.me/201012345678');
  expect(await counts(w)).toEqual({ orders: 0, receipts: 0, connections: 0 });
});

test('Guest is told explicitly when the destination is unusable, and nothing is claimed as sent or received', async ({ browser, context, page }) => {
  await context.route('https://wa.me/**', route => route.abort());
  const w = await seedWorld({ zones: ['nile'] });
  // A legacy / unusable Restaurant number and no Branch override: no destination exists.
  await prisma.restaurant.update({ where: { id: w.restaurantId }, data: { whatsappNumber: 'n/a' } });
  const dialog = await guestCart(page, w);
  await guestDetails(dialog);
  await dialog.getByRole('radio', { name: /Nile Branch/ }).check({ force: true });
  const pending = waitWhatsapp(page);
  await dialog.getByRole('button', { name: ui.en.send }).click();
  const response = await pending;
  expect(response.status()).toBe(409);
  expect((await response.json()).error.code).toBe('WHATSAPP_DESTINATION_UNAVAILABLE');
  await expect(dialog).toContainText('This branch cannot receive WhatsApp orders right now. Nothing was sent.');
  await expect(dialog.getByRole('region', { name: 'Your order message' })).toHaveCount(0);
  expect(await counts(w)).toEqual({ orders: 0, receipts: 0, connections: 0 });

  // A Branch with its own number still works for the same Restaurant.
  await prisma.branch.update({ where: { id: w.branches.giza.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  const fresh = await browser.newContext();
  await fresh.route('https://wa.me/**', route => route.abort());
  const freshPage = await fresh.newPage();
  const again = await guestCart(freshPage, w);
  await guestDetails(again);
  await again.getByRole('radio', { name: /Giza Branch/ }).check({ force: true });
  const ok = waitWhatsapp(freshPage);
  await again.getByRole('button', { name: ui.en.send }).click();
  expect(target((await (await ok).json()).data)).toBe('https://wa.me/201199999999');
  await fresh.close();
});

test('Guest never reaches an inactive Branch number (Arabic)', async ({ context, page }) => {
  await context.route('https://wa.me/**', route => route.abort());
  const w = await seedWorld({ zones: ['nile'] });
  await prisma.branch.update({ where: { id: w.branches.giza.id }, data: { whatsappNumber: BRANCH_NUMBER } });
  await prisma.branch.update({ where: { id: w.branches.giza.id }, data: { status: 'INACTIVE' } });

  await page.goto(`/q/${w.genericQr}?lang=ar`);
  await page.getByRole('button', { name: `إضافة ${w.product.nameAr}`, exact: true }).click();
  await page.getByRole('button', { name: /^عرض الطلب,/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^متابعة/ }).click();
  // The inactive Branch is not offered at all: only the active one remains, with the Restaurant fallback unused.
  await expect(dialog.getByRole('radio', { name: /فرع الجيزة/ })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('1199999999');

  // A stale page that still targets the inactive Branch is refused by the Backend, never routed.
  const stale = await page.request.post(`${API()}/api/v1/public/qr/${w.genericQr}/whatsapp-order`, {
    data: {
      clientRequestId: crypto.randomUUID(), items: [{ productId: w.productId, quantity: 1 }], fulfillment: 'PICKUP',
      branchId: w.branches.giza.id, customerName: 'Stale', customerPhone: '01012345678',
    },
  });
  expect(stale.status()).toBe(400);
  expect((await stale.json()).error.code).toBe('PICKUP_BRANCH_INVALID');
  expect(JSON.stringify(await stale.json())).not.toContain('1199999999');
  expect(await counts(w)).toEqual({ orders: 0, receipts: 0, connections: 0 });
});
