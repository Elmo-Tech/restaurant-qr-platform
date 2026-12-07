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

test('Staff sets, sees and resets a Branch WhatsApp number (English)', async ({ page }) => {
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

  // An invalid number is refused in the field, and nothing is sent.
  const requests = [];
  page.on('request', request => { if (request.method() === 'PATCH') requests.push(request.url()); });
  await dialog.getByRole('textbox', { name: /WhatsApp orders number/ }).fill('123');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toContainText('Enter a valid WhatsApp number');
  expect(requests).toEqual([]);

  // A valid national number is normalized through the shared international field.
  await dialog.getByRole('textbox', { name: /WhatsApp orders number/ }).fill(BRANCH_NATIONAL);
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(BRANCH_NUMBER);
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText('Branch number');
  await expect(dialog).toContainText('are not tracked');
  const saved = patchWait(page, w, nile);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  const response = await saved;
  expect(response.request().postDataJSON().whatsappNumber).toBe(BRANCH_NUMBER);
  expect(response.status()).toBe(200);
  await expect(dialog).toHaveCount(0);

  // The card shows the effective number, its source, and that it is routed but not tracked.
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText(BRANCH_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText('Branch number');
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText('Not tracked');
  await expect(page.getByTestId(`branch-whatsapp-${giza.id}`)).toContainText(RESTAURANT_NUMBER);
  expect(await storedBranchNumber(nile)).toBe(BRANCH_NUMBER);
  expect(await storedBranchNumber(giza)).toBeNull();

  // Reset: one action returns the Branch to the Restaurant number and sends an explicit null.
  await card(page, nile).getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: /WhatsApp orders number/ })).toHaveValue(/^011\s?99999999$/);
  await dialog.getByRole('button', { name: 'Use the restaurant number' }).click();
  await expect(dialog.getByTestId('branch-whatsapp-effective')).toContainText(RESTAURANT_NUMBER);
  const cleared = patchWait(page, w, nile);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  expect((await cleared).request().postDataJSON().whatsappNumber).toBeNull();
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).toContainText(RESTAURANT_NUMBER);
  await expect(page.getByTestId(`branch-whatsapp-${nile.id}`)).not.toContainText('Not tracked');
  expect(await storedBranchNumber(nile)).toBeNull();

  // Saving unrelated Branch details never touches the number (an untouched field is not sent).
  await card(page, giza).getByRole('button', { name: 'Edit', exact: true }).click();
  const untouched = patchWait(page, w, giza);
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  expect(Object.keys((await untouched).request().postDataJSON())).not.toContain('whatsappNumber');
});

test('Staff Branch settings are bilingual and right-to-left (Arabic)', async ({ page, context }) => {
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
  const saved = patchWait(page, w, w.branches.nile);
  await dialog.getByRole('button', { name: 'حفظ التغييرات' }).click();
  expect((await saved).request().postDataJSON().whatsappNumber).toBeNull();
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toContainText('رقم المطعم');
});

test('Branch permissions and Tenancy hold in the browser', async ({ page, browser }) => {
  const w = await seedWorld();
  const other = await seedWorld();
  const scoped = await addStaff(w, 'MANAGER', { branchIds: [w.branches.nile.id] });
  const cashier = await addStaff(w, 'CASHIER');
  const outsider = await addStaff(other, 'OWNER');

  // A Branch-scoped manager sees and edits only their own Branch.
  await login(page, scoped);
  await page.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toBeVisible();
  await expect(page.getByTestId(`branch-whatsapp-${w.branches.giza.id}`)).toHaveCount(0);
  await card(page, w.branches.nile).getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: /WhatsApp orders number/ }).fill(BRANCH_NATIONAL);
  const saved = patchWait(page, w, w.branches.nile);
  await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
  expect((await saved).status()).toBe(200);
  expect(await storedBranchNumber(w.branches.giza)).toBeNull();

  // The same session cannot change another Branch through the API either.
  const cookies = await page.context().cookies();
  const header = cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
  const forbidden = await page.request.patch(`${API()}/api/v1/restaurants/${w.restaurantId}/branches/${w.branches.giza.id}`, {
    headers: { cookie: header, origin: process.env.WR_WEB_ORIGIN }, data: { whatsappNumber: BRANCH_NUMBER },
  });
  expect([403, 404]).toContain(forbidden.status());
  expect(await storedBranchNumber(w.branches.giza)).toBeNull();

  // Without branches.manage the number is visible but read-only.
  const readOnly = await browser.newContext();
  const readPage = await readOnly.newPage();
  await login(readPage, cashier);
  await readPage.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(readPage.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toContainText(BRANCH_NUMBER);
  await expect(readPage.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await readOnly.close();

  // Another Tenant's Owner never sees this Restaurant's numbers.
  const foreign = await browser.newContext();
  const foreignPage = await foreign.newPage();
  await login(foreignPage, outsider);
  await foreignPage.goto(`/staff/restaurants/${w.restaurantId}/settings/branches`);
  await expect(foreignPage.getByTestId(`branch-whatsapp-${w.branches.nile.id}`)).toHaveCount(0);
  await expect(foreignPage.locator('body')).not.toContainText(BRANCH_NUMBER);
  await foreign.close();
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
