/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2: answers and navigation follow the current page, the permissions, the Branch scope and the package.
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const NEW_PRODUCT = `${h.BASE}/menu/products/new`;
const link = (panel, id) => panel.locator(`[data-help-action="${id}"]`);

/** Asks the question by its stable id through its category list (independent of wording). */
async function askById(panel, topic, id) {
  await panel.locator(`[data-help-topic="${topic}"]`).click();
  await panel.locator(`[data-help-topic-answer="${topic}"] [data-help-question="${id}"]`).last().click();
  return h.answerOf(panel, id).last();
}

test('an action button opens the existing page, closes the dialog, and the conversation is kept', async ({ page, context }) => {
  await h.open(page, context, { path: '/menu' });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'how do I add a product');
  const button = link(panel, 'newProduct');
  await expect(button).toHaveAttribute('href', NEW_PRODUCT);
  await expect(button).toHaveText(/Add a product/);
  await button.click();
  await expect(page).toHaveURL(new RegExp(`${NEW_PRODUCT}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Back / Forward are route changes too: an open dialog closes rather than hovering over the new page.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${h.BASE}/menu(\\?.*)?$`));
  const reopened = await h.openPanel(page);
  await expect(h.answerOf(reopened, 'products.add')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`${NEW_PRODUCT}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the page links use the Restaurant workspace routes only', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  for (const [topic, id] of [['menu', 'menu.category'], ['whatsapp', 'whatsapp.ordering'], ['qr', 'qr.restaurant'], ['subscription', 'subscription.upgrade'], ['orders', 'orders.flow']]) {
    const answer = await askById(panel, topic, id);
    const hrefs = await answer.locator('a[data-help-action]').evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
    expect(hrefs.length, id).toBeGreaterThan(0);
    for (const href of hrefs) expect(href, id).toMatch(new RegExp(`^${h.BASE}(/[a-z-]+)*$`));
  }
});

test('permission-aware: a view-only member gets the explanation, no Add button, and the reason', async ({ page, context }) => {
  await h.open(page, context, { permissions: ['menu.view'] });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'how do I add a product');
  const answer = h.answerOf(panel, 'products.add');
  await expect(answer).toContainText('Create & Continue');
  await expect(link(panel, 'newProduct')).toHaveCount(0);
  await expect(link(panel, 'menus')).toHaveAttribute('href', `${h.BASE}/menu`);
  await expect(answer.locator('[data-help-note="warning"]')).toContainText('menu management permission');
});

test('permission-aware: with no menu permission at all, no menu page is offered and the reason is given once', async ({ page, context }) => {
  await h.open(page, context, { permissions: ['orders.view', 'orders.accept', 'tables.view'] });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'how do I add a product');
  const answer = h.answerOf(panel, 'products.add');
  await expect(answer).toBeVisible();
  await expect(answer.locator('a[data-help-action]')).toHaveCount(0);
  await expect(answer.locator('[data-help-note]')).toHaveCount(1);
  // The same member is still offered what they CAN open.
  await h.ask(panel, 'accept an order');
  await expect(link(panel, 'orders')).toHaveAttribute('href', `${h.BASE}/orders`);
});

test('Branch scope: menu.manage on assigned branches only is a branch limit, and the write page is withheld', async ({ page, context }) => {
  await h.open(page, context, { allBranches: false });
  const panel = await h.openPanel(page);
  await expect(panel.getByText(msg('en', 'help.scope.limited'))).toBeVisible();
  await h.ask(panel, 'how do I add a product');
  await expect(link(panel, 'newProduct')).toHaveCount(0);
  await expect(h.answerOf(panel, 'products.add').locator('[data-help-note="warning"]')).toContainText('specific branches');
  await h.ask(panel, 'branch whatsapp number');
  const branchAnswer = h.answerOf(panel, 'whatsapp.branch-number');
  await expect(branchAnswer.locator('[data-help-note="warning"]')).toContainText('all branches');
  // Viewing the Branches page is still fine for a branch manager.
  await expect(link(panel, 'branches')).toHaveAttribute('href', `${h.BASE}/settings/branches`);
});

test('Branch scope: a member of every branch sees the full-access chip and no limit note', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await expect(panel.getByText(msg('en', 'help.scope.all'))).toBeVisible();
  await h.ask(panel, 'how do I add a product');
  await expect(link(panel, 'newProduct')).toBeVisible();
  await expect(h.answerOf(panel, 'products.add').locator('[data-help-note]')).toHaveCount(0);
});

test('package entitlements: a feature the package lacks is explained, with no page to open', async ({ page, context }) => {
  await h.open(page, context, { features: { OFFERS: false, WHATSAPP_ORDERING: false, MENU_IMPORT: false, TABLE_ORDERING: false, DASHBOARD_ORDERING: false, KITCHEN: false } });
  const panel = await h.openPanel(page);

  await h.ask(panel, 'create an offer bundle');
  const offers = h.answerOf(panel, 'menu.offers');
  await expect(offers.locator('[data-help-note="warning"]').first()).toContainText('not included in your package');
  await expect(link(offers, 'offers')).toHaveCount(0);

  await h.ask(panel, 'enable whatsapp ordering');
  const whatsapp = h.answerOf(panel, 'whatsapp.ordering');
  await expect(whatsapp.locator('[data-help-note="warning"]').first()).toContainText('WhatsApp ordering is not included');

  await h.ask(panel, 'import menu from excel');
  await expect(h.answerOf(panel, 'menu.import').locator('[data-help-note="warning"]').first()).toContainText('not turned on');

  await h.ask(panel, 'why cant i see my orders');
  const orders = h.answerOf(panel, 'orders.none');
  await expect(orders.locator('[data-help-note="warning"]')).toContainText('does not send orders to the dashboard');
  await expect(link(orders, 'orders')).toHaveCount(0);

  // The access answer lists exactly what this package leaves out.
  await h.ask(panel, 'why is a feature missing');
  await expect(h.answerOf(panel, 'subscription.access').locator('[data-help-note="warning"]').first()).toContainText('WhatsApp ordering');
});

test('package entitlements: the same questions get their pages when the package includes the feature', async ({ page, context }) => {
  await h.open(page, context, { features: { OFFERS: true, MENU_IMPORT: true } });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'create an offer bundle');
  await expect(link(h.answerOf(panel, 'menu.offers'), 'offers')).toHaveAttribute('href', `${h.BASE}/menu/offers`);
  await h.ask(panel, 'import menu from excel');
  await expect(link(h.answerOf(panel, 'menu.import'), 'menuImport')).toHaveAttribute('href', `${h.BASE}/menu/import`);
});

test('menu import is withheld in a demo restaurant with its own reason', async ({ page, context }) => {
  await h.open(page, context, { features: { MENU_IMPORT: true }, restaurant: { demoExpiresAt: new Date(Date.now() + 86_400_000).toISOString() } });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'import menu from excel');
  const answer = h.answerOf(panel, 'menu.import');
  await expect(answer.locator('[data-help-note="warning"]')).toContainText('demo');
  await expect(link(answer, 'menuImport')).toHaveCount(0);
});

test('Restaurant settings shape the answer: WhatsApp number missing / ordering switched off', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'enable whatsapp ordering');
  const answer = h.answerOf(panel, 'whatsapp.ordering');
  await expect(answer.locator('[data-help-note="info"]')).toContainText('currently off');
  await expect(answer.locator('[data-help-note="warning"]')).toContainText('no WhatsApp number yet');
  await expect(link(answer, 'profile')).toHaveAttribute('href', `${h.BASE}/settings/profile`);
  await expect(link(answer, 'ordering')).toHaveAttribute('href', `${h.BASE}/settings/ordering`);
});

test('WhatsApp routing is never presented as tracking', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'what does not tracked mean for whatsapp');
  const answer = h.answerOf(panel, 'whatsapp.tracking');
  await expect(answer).toContainText('are not tracked');
  await expect(answer).toContainText('not counted as verified');
  await expect(answer).not.toContainText(/guaranteed|always delivered/i);
});

test('the current page ranks the suggestions: Menu leads with product questions, Subscription with plan questions', async ({ page, context }) => {
  await h.open(page, context, { path: '/menu' });
  let panel = await h.openPanel(page);
  await expect(panel.getByText(msg('en', 'help.here', { page: msg('en', 'menuHub.menus') }))).toBeVisible();
  const onMenu = await panel.locator('[data-help-tray] [data-help-question]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-help-question')));
  expect(onMenu.slice(0, 2).every((id) => id.startsWith('menu.') || id.startsWith('products.')), onMenu.join()).toBe(true);
  await page.keyboard.press('Escape');

  await page.goto(`${h.BASE}/subscription`);
  await page.locator('main').waitFor();
  panel = await h.openPanel(page);
  await expect(panel.getByText(msg('en', 'help.here', { page: msg('en', 'nav.subscription') }))).toBeVisible();
  const onSubscription = await panel.locator('[data-help-tray] [data-help-question]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-help-question')));
  expect(onSubscription[0].startsWith('subscription.'), onSubscription.join()).toBe(true);
});

test('suggestions skip actions the member cannot take', async ({ page, context }) => {
  await h.open(page, context, { path: '/menu', permissions: ['menu.view'] });
  const panel = await h.openPanel(page);
  const ids = await panel.locator('[data-help-tray] [data-help-question]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-help-question')));
  expect(ids).not.toContain('products.add');
  expect(ids).not.toContain('menu.import');
});

test('a read-only member can still read the whole answer, and the explanation says who can change it', async ({ page, context }) => {
  await h.open(page, context, { permissions: ['menu.view'] });
  const panel = await h.openPanel(page);
  await h.ask(panel, 'why cant I edit products');
  const answer = h.answerOf(panel, 'products.readonly');
  await expect(answer).toContainText('permission to manage the menu');
  await expect(answer.locator('[data-help-note="warning"]')).toContainText('Ask an owner or a manager');
});
