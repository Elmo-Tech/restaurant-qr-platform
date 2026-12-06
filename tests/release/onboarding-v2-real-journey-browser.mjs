// Onboarding V2 REAL-mode browser journey: the complete operator path through the Platform UI, asserted against the
// authoritative server state (Platform API reads, the owner's own API session and the PUBLIC guest endpoints), not
// only against labels. One process = one variant (language x viewport); scripts/release/onboarding-v2-browser-journey.sh
// starts the disposable stack and runs the four variants. Setup and assertions: docs/02-technical/ONBOARDING_V2_BROWSER_JOURNEY.md.
//
// Safety conventions (same as tests/release/onboarding-ux-browser-smoke.mjs): loopback-only origins, an isolated
// Playwright module (UX_PLAYWRIGHT_MODULE, absolute path), writes only through the real Platform API and UI, and NO
// direct database access. Screenshots go to UX_JOURNEY_OUT (default: under os.tmpdir()), never into the repository.
//
// Environment:
//   UX_API_ORIGIN / UX_PLATFORM_ORIGIN   http://127.0.0.1:<port> (loopback only)
//   UX_ADMIN_EMAIL / UX_ADMIN_PASSWORD   the disposable Platform operator
//   UX_PLAYWRIGHT_MODULE                 absolute path of an isolated Playwright package
//   UX_BROWSER_CHANNEL                   e.g. "chrome" (default: Playwright's own Chromium)
//   UX_LANG                              en | ar (console language, default en)
//   UX_VIEWPORT                          desktop (1280x900) | mobile (390x844, touch) (default desktop)
//   UX_JOURNEY_OUT                       screenshot directory (default <os.tmpdir()>/onboarding-v2-journey-shots)
//   UX_I18N_DIR                          directory with the console i18n sources (default apps/platform/src/lib/i18n)
//   UX_SKIP_INACTIVE_LABEL_UI=1          skip ONLY the "inactive additional branch is labelled in review / handoff" UI check
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

// ------------------------------------------------------------------------------------------------ configuration
const playwrightPath = process.env.UX_PLAYWRIGHT_MODULE ?? 'playwright';
assert.ok(playwrightPath === 'playwright' || isAbsolute(playwrightPath), 'Use the absolute path of an isolated Playwright module (UX_PLAYWRIGHT_MODULE)');
const { chromium } = createRequire(import.meta.url)(playwrightPath);
const loopback = (value) => {
  const url = new URL(value);
  assert.equal(url.protocol, 'http:');
  assert.equal(url.hostname, '127.0.0.1', 'The onboarding journey must stay on loopback');
  assert.ok(url.port);
  return url.origin;
};
const api = loopback(process.env.UX_API_ORIGIN ?? 'http://127.0.0.1:32240');
const platform = loopback(process.env.UX_PLATFORM_ORIGIN ?? 'http://127.0.0.1:32242');
const adminEmail = process.env.UX_ADMIN_EMAIL ?? 'operator@example.test';
const adminPassword = process.env.UX_ADMIN_PASSWORD;
assert.ok(adminPassword, 'UX_ADMIN_PASSWORD must be set for the disposable Platform operator');
const lang = process.env.UX_LANG ?? 'en';
assert.ok(['en', 'ar'].includes(lang), 'UX_LANG must be en or ar');
const viewportName = process.env.UX_VIEWPORT ?? 'desktop';
assert.ok(['desktop', 'mobile'].includes(viewportName), 'UX_VIEWPORT must be desktop or mobile');
const mobile = viewportName === 'mobile';
const ar = lang === 'ar';
const variant = `${lang}/${viewportName}`;
const shotDir = resolve(process.env.UX_JOURNEY_OUT ?? join(tmpdir(), 'onboarding-v2-journey-shots'));
assert.ok(relative(root, shotDir).startsWith('..') || isAbsolute(relative(root, shotDir)), `UX_JOURNEY_OUT must not be inside the repository (${shotDir})`);
mkdirSync(shotDir, { recursive: true });

const tag = randomUUID().slice(0, 8);
const base = `${api}/api/v1/platform`;
const cases = '/onboarding-cases';
// Throwaway values for this run only.
const ownerPassword = `Own-${randomBytes(9).toString('hex')}`;
const ownerEmail = `journey-${tag}@example.test`;
const restaurantName = ar ? `مطعم الرحلة ${tag}` : `Journey Cafe ${tag}`;
const mainBranchName = ar ? 'الفرع الرئيسي' : 'Main';
const extraBranchName = ar ? `فرع المعادي ${tag}` : `Maadi ${tag}`;
const extraBranchAddress = ar ? 'شارع ٩، المعادي' : '9 Road, Maadi';
const whatsapp = '+201000000099';
const otherLang = ar ? 'en' : 'ar';

// ------------------------------------------------------------------------------------------------ UI text from the app's own i18n tables
// The console strings are the single source: labels are looked up by key in the language under test, so a copy
// change cannot silently desynchronise this script, and a renamed key fails here with its name.
process.removeAllListeners('warning'); // the .ts import below triggers a harmless MODULE_TYPELESS_PACKAGE_JSON notice
registerHooks({
  resolve(specifier, context, next) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL) {
      const target = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(target))) return { url: target.href, shortCircuit: true, format: 'module-typescript' };
    }
    return next(specifier, context);
  },
});
// UX_I18N_DIR: the runner snapshots these files right before it builds the Platform, so the labels always belong to
// the build under test even while the sources are being edited. Default: the working tree.
const i18nDir = resolve(process.env.UX_I18N_DIR ?? join(root, 'apps', 'platform', 'src', 'lib', 'i18n'));
const { MESSAGES } = await import(pathToFileURL(join(i18nDir, 'messages.ts')).href);
const table = MESSAGES[lang];
/** The console string for `key` in the language under test, `{name}` placeholders filled. */
function t(key, params) {
  const text = table[key];
  assert.equal(typeof text, 'string', `i18n key "${key}" no longer exists in apps/platform/src/lib/i18n/messages.ts`);
  return params ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match)) : text;
}
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = (text) => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`);

// ------------------------------------------------------------------------------------------------ fixtures: real PNGs without a dependency
function png(width, height, [red, green, blue]) {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([red, green, blue], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const files = {
  logo: { name: 'logo-first.png', mimeType: 'image/png', buffer: png(400, 400, [34, 170, 119]) },
  logoReplacement: { name: 'logo-second.png', mimeType: 'image/png', buffer: png(300, 300, [170, 82, 34]) },
  cover: { name: 'cover-first.png', mimeType: 'image/png', buffer: png(1600, 900, [51, 119, 170]) },
  coverAgain: { name: 'cover-second.png', mimeType: 'image/png', buffer: png(1200, 500, [120, 51, 170]) },
  dish: { name: 'dish.png', mimeType: 'image/png', buffer: png(600, 400, [204, 136, 68]) },
};

// ------------------------------------------------------------------------------------------------ server-state helpers
async function data(response, status) {
  const json = await response.json().catch(() => null);
  const path = new URL(response.url()).pathname;
  assert.equal(response.status(), status, `HTTP ${path}: ${json?.error?.code ?? 'unexpected'} ${JSON.stringify(json?.error?.problems ?? [])}`);
  return json.data;
}
const control = (context, method, path, payload) =>
  context.request.fetch(`${base}${path}`, { method, headers: { origin: platform }, ...(payload === undefined ? {} : { data: payload }) });
const current = async (context, id) => data(await control(context, 'GET', `${cases}/${id}`), 200);
/** Polls the AUTHORITATIVE state (the autosave reaching the server), never a UI label or a fixed sleep. */
async function until(context, id, check, label, timeout = 25_000) {
  const deadline = Date.now() + timeout;
  let view;
  for (;;) {
    view = await current(context, id);
    if (check(view)) return view;
    if (Date.now() > deadline) assert.fail(`Timed out waiting for ${label}; last status ${view.status}, revision ${view.revision}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  }
}

// ------------------------------------------------------------------------------------------------ browser
const browser = await chromium.launch({ channel: process.env.UX_BROWSER_CHANNEL || undefined });
const problems = [];
let stepNumber = 0;
let context;
let page;
try {
  context = await browser.newContext({
    locale: ar ? 'ar-EG' : 'en-US',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    ...(mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  context.setDefaultTimeout(25_000);
  await context.addCookies([{ name: 'platform_ui_locale', value: lang, url: platform }]);
  page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`uncaught page error after checkpoint ${stepNumber} at ${new URL(page.url()).pathname}: ${error.message.split('\n')[0]}`));
  page.on('response', (response) => {
    if (response.status() >= 500) problems.push(`HTTP ${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`);
  });

  /** Every step: document direction and language, no horizontal overflow, then a screenshot. */
  async function checkpoint(name) {
    const layout = await page.evaluate(() => ({
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
      scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
      clientWidth: document.documentElement.clientWidth,
    }));
    assert.equal(layout.dir, ar ? 'rtl' : 'ltr', `document dir at "${name}"`);
    assert.ok(layout.lang.startsWith(lang), `document lang at "${name}": ${layout.lang}`);
    assert.ok(layout.scrollWidth <= layout.clientWidth + 1, `horizontal overflow at "${name}" (${variant}): ${layout.scrollWidth} > ${layout.clientWidth}`);
    stepNumber += 1;
    await page.screenshot({ path: join(shotDir, `${lang}-${viewportName}-${String(stepNumber).padStart(2, '0')}-${name}.png`), fullPage: true });
  }
  const visible = (locator) => locator.filter({ visible: true });
  const button = (name) => visible(page.getByRole('button', { name: exact(name) })).first();
  const stepNav = () => page.getByRole('navigation', { name: t('onboarding.stepsLabel') }).locator('ol > li');
  const stepIndex = { mode: 0, customer: 1, branding: 2, branches: 3, menu: 4, review: 5, handoff: 6 };
  async function openStep(name) {
    await stepNav().nth(stepIndex[name]).getByRole('button').click();
    await visible(page.locator('#onboarding-step-heading')).filter({ hasText: t(`onboarding.step.${name}`) }).waitFor();
  }
  async function fillField(selector, value) {
    const input = page.locator(selector);
    await input.scrollIntoViewIfNeeded();
    await input.fill(value);
  }

  // ---------------------------------------------------------------------------------------------- 1. sign in
  await page.goto(`${platform}/login`);
  await page.getByLabel(t('login.email'), { exact: true }).fill(adminEmail);
  await page.getByLabel(t('login.password'), { exact: true }).fill(adminPassword);
  await checkpoint('login');
  await button(t('login.submit')).click();
  await page.waitForURL(`${platform}/`);

  // ---------------------------------------------------------------------------------------------- 2. create the case, REAL + package
  const pkg = await data(await control(context, 'POST', '/packages', {
    nameAr: `باقة الرحلة ${tag}`,
    nameEn: `Journey Package ${tag}`,
    features: ['DASHBOARD_ORDERING', 'WHATSAPP_ORDERING', 'TABLE_ORDERING'],
  }), 201);
  await page.goto(`${platform}/onboarding`);
  await button(t('onboarding.new')).click();
  await page.waitForURL(/\/onboarding\/[0-9a-f-]{36}$/);
  const caseId = page.url().split('/').at(-1);
  await visible(page.locator('#onboarding-step-heading')).filter({ hasText: t('onboarding.step.mode') }).waitFor();
  await page.getByRole('radio', { name: t('onboarding.mode.REAL') }).check();
  await page.getByRole('radio', { name: new RegExp(escapeRegExp(tag)) }).check();
  await until(context, caseId, (view) => view.mode === 'REAL' && view.modeConfig.packageId === pkg.id, 'REAL mode and the package to be saved');
  await checkpoint('mode-real-package');
  await button(t('onboarding.continue')).click();
  await visible(page.locator('#onboarding-step-heading')).filter({ hasText: t('onboarding.step.customer') }).waitFor();

  // ---------------------------------------------------------------------------------------------- 3. customer details
  await fillField('#ob-r-name', restaurantName);
  await page.locator('#ob-r-type').selectOption('CAFE');
  await fillField('#ob-r-branch', mainBranchName);
  await page.locator('#ob-r-country').selectOption('EG');
  await fillField('#ob-r-currency', 'EGP');
  await fillField('#ob-r-timezone', 'Africa/Cairo');
  await page.locator('#ob-r-locale').selectOption(lang);
  await page.getByRole('group', { name: t('onboarding.s1.additionalLocales') }).getByRole('checkbox').first().check();
  await fillField('#ob-r-whatsapp', whatsapp);
  await fillField('#ob-r-address', ar ? 'شارع التحرير، القاهرة' : '1 Tahrir Street, Cairo');
  await fillField('#ob-o-name', ar ? 'مالك الرحلة' : 'Journey Owner');
  await fillField('#ob-o-phone', '+201000000001');
  await fillField('#ob-o-email', ownerEmail);
  await page.locator('#acquisition-type').selectOption('PAID_AD');
  await page.locator('#acquisition-platform').selectOption('FACEBOOK');
  await fillField('#acquisition-campaign', 'onboarding v2 journey');
  let view = await until(context, caseId, (v) => v.details.owner.email === ownerEmail && v.details.acquisition?.sourcePlatform === 'FACEBOOK' && v.details.restaurant.whatsapp === whatsapp,
    'the customer step to be saved');
  assert.equal(view.details.restaurant.defaultLocale, lang);
  assert.deepEqual(view.details.restaurant.additionalLocales, [otherLang]);
  await checkpoint('customer');
  await button(t('onboarding.continue')).click();
  await visible(page.locator('#onboarding-step-heading')).filter({ hasText: t('onboarding.step.branding') }).waitFor();
  view = await until(context, caseId, (v) => v.completedSteps.includes('customer'), 'the customer step to be completed');

  // ---------------------------------------------------------------------------------------------- 4. branding: upload, replace, remove, re-add
  const inputs = page.locator('input[type=file]');
  assert.equal(await inputs.count(), 2, 'one file input per branding asset (logo, cover)');
  // One upload at a time: the controls are locked while a request is in flight.
  await inputs.nth(0).setInputFiles(files.logo);
  await until(context, caseId, (v) => v.branding.logo.present, 'the logo to be staged');
  await page.getByRole('img', { name: t('onboarding.branding.previewAlt.logo') }).waitFor();
  await inputs.nth(1).setInputFiles(files.cover);
  view = await until(context, caseId, (v) => v.branding.logo.present && v.branding.cover.present, 'logo and cover to be staged');
  assert.deepEqual([view.branding.logo.width, view.branding.logo.height], [400, 400]);
  assert.deepEqual([view.branding.cover.width, view.branding.cover.height], [1600, 900]);
  await page.getByRole('img', { name: t('onboarding.branding.previewAlt.logo') }).waitFor();
  await page.getByRole('img', { name: t('onboarding.branding.previewAlt.cover') }).waitFor();
  const stagedLogoAt = view.branding.logo.stagedAt;
  const raw = JSON.stringify(view.branding);
  assert.ok(!raw.includes('/media/') && !raw.includes('logo-first'), 'the case view exposes neither a storage path nor the client file name');
  await checkpoint('branding-uploaded');

  await inputs.nth(0).setInputFiles(files.logoReplacement); // "Replace" opens this same input
  view = await until(context, caseId, (v) => v.branding.logo.width === 300 && v.branding.logo.stagedAt !== stagedLogoAt, 'the logo to be replaced');
  assert.equal(view.branding.cover.width, 1600, 'replacing the logo leaves the cover untouched');
  await checkpoint('branding-logo-replaced');

  // Remove the cover: the destructive action asks for confirmation first.
  await page.locator('section', { has: page.getByRole('heading', { name: t('onboarding.branding.cover.title') }) })
    .last() // the innermost section: the wizard's own section contains it too
    .getByRole('button', { name: exact(t('onboarding.branding.remove')) }).click();
  await page.getByText(t('onboarding.branding.confirmRemove')).waitFor();
  assert.equal((await current(context, caseId)).branding.cover.present, true, 'nothing is removed before the confirmation');
  await checkpoint('branding-remove-confirm');
  await button(t('onboarding.branding.confirmRemoveYes')).click();
  view = await until(context, caseId, (v) => !v.branding.cover.present, 'the cover to be removed');
  assert.equal(view.branding.logo.present, true, 'removing the cover leaves the logo');
  await checkpoint('branding-cover-removed');

  await inputs.nth(1).setInputFiles(files.coverAgain);
  view = await until(context, caseId, (v) => v.branding.cover.present && v.branding.cover.width === 1200, 'the cover to be added again');
  assert.deepEqual([view.branding.logo.width, view.branding.cover.width, view.branding.cover.height], [300, 1200, 500]);
  await checkpoint('branding-cover-readded');

  // ---------------------------------------------------------------------------------------------- 5. branches & operations
  await openStep('branches');
  await button(t('onboarding.branches.add')).click();
  const branchSection = page.locator('li', { has: page.getByLabel(t('onboarding.branches.branch.name'), { exact: true }) }).first();
  await branchSection.getByLabel(t('onboarding.branches.branch.name'), { exact: true }).fill(extraBranchName);
  await branchSection.getByLabel(t('onboarding.branches.branch.address'), { exact: true }).fill(extraBranchAddress);
  await branchSection.getByLabel(t('onboarding.branches.branch.phone'), { exact: true }).fill('+201000000077');
  view = await until(context, caseId, (v) => v.details.operations.branches.length === 1 && v.details.operations.branches[0].name === extraBranchName,
    'the additional branch to be saved');
  assert.equal(view.details.operations.branches[0].address, extraBranchAddress);
  assert.equal(view.operations.ordering.state, 'READY');
  const decision = view.operations.ordering.decision;
  assert.equal(decision.entitlements.dashboard, true, 'the package includes dashboard ordering');
  assert.equal(decision.entitlements.whatsapp, true, 'the package includes WhatsApp ordering');
  assert.equal(decision.choiceAvailable, true, 'a valid WhatsApp number makes the destination choice available');
  assert.equal(decision.effective.whatsapp, false, 'Dashboard is the default destination');
  // The ordering preview is rendered from that server decision.
  await page.getByText(t('onboarding.branches.ordering.preview'), { exact: true }).waitFor();
  const whatsappRow = page.locator('li', { hasText: t('onboarding.branches.ordering.whatsapp') }).filter({ hasText: t('onboarding.branches.ordering.no') });
  await whatsappRow.first().waitFor();
  await checkpoint('branches-added');

  // The destination choice: WhatsApp instead of the dashboard; the server recomputes the preview.
  await page.getByRole('radio', { name: t('onboarding.branches.ordering.destination.WHATSAPP') }).check();
  view = await until(context, caseId, (v) => v.details.operations.ordering.destination === 'WHATSAPP' && v.operations.ordering.decision?.effective.whatsapp === true,
    'the WhatsApp destination to be saved and previewed by the server');
  assert.equal(view.operations.ordering.decision.routing, 'WHATSAPP');
  await page.locator('li', { hasText: t('onboarding.branches.ordering.whatsapp') }).filter({ hasText: t('onboarding.branches.ordering.yes') }).first().waitFor();
  assert.ok(await page.getByRole('radio', { name: t('onboarding.branches.ordering.destination.WHATSAPP') }).isChecked());
  await checkpoint('branches-whatsapp');

  // ---------------------------------------------------------------------------------------------- 6. menu: menu, category, product, price, image
  await openStep('menu');
  const editor = () => page.getByRole('region', { name: t('onboarding.menuWorkspace.editorRegion') });
  const back = () => button(t('onboarding.menuWorkspace.backToProducts'));
  const menuName = ar ? 'القائمة الرئيسية' : 'Main menu';
  const categoryName = ar ? 'مشروبات ساخنة' : 'Hot drinks';
  const productName = ar ? 'قهوة تركي' : 'Turkish coffee';
  const productOtherName = ar ? 'Turkish coffee' : 'قهوة تركي';
  await button(t('onboarding.menu.add.menu')).click();
  await editor().getByLabel(t('onboarding.menu.name'), { exact: true }).fill(menuName);
  await back().click();
  await button(t('onboarding.menu.add.category')).click();
  await editor().getByLabel(t('onboarding.menu.name'), { exact: true }).fill(categoryName);
  await back().click();
  await button(t('onboarding.menu.add.product')).click();
  await editor().getByLabel(t('onboarding.menu.name'), { exact: true }).fill(productName);
  await editor().getByRole('tab').nth(1).click(); // the other language of the restaurant
  await editor().getByLabel(t('onboarding.menu.name'), { exact: true }).fill(productOtherName);
  await editor().getByLabel(t('onboarding.menu.price')).fill('45.50');
  await editor().locator('input[type=file]').first().setInputFiles(files.dish);
  view = await until(context, caseId, (v) => {
    const product = v.menuDraft?.menus?.[0]?.categories?.[0]?.products?.[0];
    return product?.price === '45.50' && product.image?.source === 'STAGED';
  }, 'the menu draft (menu, category, product, price, staged image) to be saved');
  const draftMenu = view.menuDraft.menus[0];
  assert.equal(draftMenu.translations.find((entry) => entry.locale === lang).name, menuName);
  assert.equal(draftMenu.categories[0].translations.find((entry) => entry.locale === lang).name, categoryName);
  const draftProduct = draftMenu.categories[0].products[0];
  assert.equal(draftProduct.translations.find((entry) => entry.locale === lang).name, productName);
  assert.equal(draftProduct.translations.find((entry) => entry.locale === otherLang).name, productOtherName);
  assert.deepEqual(view.problems.menu, [], 'the menu draft has no problems');
  await checkpoint('menu-product');
  await back().click();
  await checkpoint('menu-list');

  // ---------------------------------------------------------------------------------------------- 7. review, submit, provision
  await openStep('review');
  await page.getByText(t('onboarding.branches.summary.branchesValue', { count: 1 })).first().waitFor();
  const inactiveKeys = Object.keys(MESSAGES.en).filter((key) => key.startsWith('onboarding.') && /inactive/i.test(MESSAGES.en[key])
    && !key.startsWith('onboarding.menuWorkspace.') && key !== 'onboarding.branches.list.hint');
  const labelGaps = [];
  // Checked after every other assertion, so one missing label never hides a server-side failure.
  async function expectInactiveLabel(where) {
    if (process.env.UX_SKIP_INACTIVE_LABEL_UI === '1') return;
    const text = await page.locator('main').innerText();
    const labelled = inactiveKeys.some((key) => new RegExp(escapeRegExp(table[key]).replace(/\\\{\w+\\\}/g, '.+')).test(text));
    if (!labelled) labelGaps.push(`The ${where} does not label the additional branch as inactive (no visible text from ${JSON.stringify(inactiveKeys)}; the Branches step only says so in its list hint)`);
  }
  await checkpoint('review');
  await expectInactiveLabel('review step');
  await button(t('onboarding.review.submit')).click();
  view = await until(context, caseId, (v) => v.status === 'READY_FOR_REVIEW', 'the case to be submitted for review');
  await page.getByLabel(t('onboarding.final.password'), { exact: true }).fill(ownerPassword);
  await checkpoint('provision');
  await button(t('onboarding.final.start')).click();
  view = await until(context, caseId, (v) => ['READY', 'FAILED'].includes(v.status), 'provisioning to finish', 90_000);
  assert.equal(view.status, 'READY', `provisioning ended ${view.status} (${view.lastErrorCode ?? 'no error code'})`);
  assert.ok(!JSON.stringify(view).includes(ownerPassword), 'the owner password is never returned by the API');

  // ---------------------------------------------------------------------------------------------- 8. handoff
  await openStep('handoff');
  assert.ok(view.restaurantId, 'the case points at the created restaurant');
  assert.ok(view.handoff?.guestMenuUrl && view.handoff?.staffLoginUrl, 'handoff links exist once the case is READY');
  await page.getByText(t('onboarding.handoff.guestLink'), { exact: true }).first().waitFor();
  await checkpoint('handoff');
  await expectInactiveLabel('handoff step');

  // ---------------------------------------------------------------------------------------------- 9. server-state assertions
  // 9a. the case
  const ready = await current(context, caseId);
  assert.equal(ready.status, 'READY');
  assert.equal(ready.branding.logo.attached, true, 'the staged logo was attached to the restaurant');
  assert.equal(ready.branding.cover.attached, true, 'the staged cover was attached to the restaurant');
  assert.equal(ready.details.operations.branches.length, 1);

  // 9b. the owner can sign in with the password set in the UI and sees the branches
  const guestOrigin = new URL(ready.handoff.guestMenuUrl).origin;
  const login = await fetch(`${api}/api/v1/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: guestOrigin }, body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
  });
  assert.equal(login.status, 200, 'the owner signs in with the password chosen in the UI');
  const cookie = login.headers.getSetCookie().map((entry) => entry.split(';')[0]).join('; ');
  assert.ok(cookie, 'the owner login set a session cookie');
  const branchesResponse = await fetch(`${api}/api/v1/restaurants/${ready.restaurantId}/branches`, { headers: { cookie, origin: guestOrigin } });
  assert.equal(branchesResponse.status, 200);
  const branches = (await branchesResponse.json()).data;
  assert.equal(branches.length, 2, 'the main branch plus the one additional branch');
  const extra = branches.find((branch) => branch.name === extraBranchName);
  assert.ok(extra, `the additional branch "${extraBranchName}" exists`);
  assert.equal(extra.status, 'INACTIVE', 'the additional branch is created INACTIVE until Staff activates it');
  assert.equal(branches.filter((branch) => branch.status === 'ACTIVE').length, 1, 'only the main branch is ACTIVE');
  assert.notEqual(branches.find((branch) => branch.id !== extra.id).name, extraBranchName);

  // 9b'. the restaurant as the Platform sees it: the WhatsApp choice made in the UI reached its ordering settings
  const restaurant = await data(await control(context, 'GET', `/restaurants/${ready.restaurantId}`), 200);
  assert.equal(restaurant.settings.whatsappOrderingEnabled, true, 'the WhatsApp destination chosen in the UI is enabled on the restaurant');
  assert.ok(restaurant.owners.some((owner) => owner.email === ownerEmail), 'the owner account exists');

  // 9c. public guest endpoints: logo, cover and the product image are served from /media without any credential
  const slug = decodeURIComponent(new URL(ready.handoff.guestMenuUrl).pathname.split('/').at(-1));
  const menuResponse = await fetch(`${api}/api/v1/public/qr/${encodeURIComponent(slug)}/menu`);
  assert.equal(menuResponse.status, 200, 'the public guest menu is served');
  const publicMenu = (await menuResponse.json()).data;
  assert.equal(publicMenu.context.restaurant.name, restaurantName);
  const mediaPath = /^\/media\/[0-9a-f-]{36}\.(png|jpg|webp)$/;
  const product = publicMenu.menu.categories.flatMap((category) => category.products).find((item) => item.name === productName || item.name === productOtherName);
  assert.ok(product, 'the product created in the UI is on the public menu');
  assert.equal(product.availability, 'AVAILABLE');
  const expectedSize = { logo: [300, 300], cover: [1200, 500], 'product image': [600, 400] }; // the LAST file uploaded for each
  const publicAssets = { logo: publicMenu.context.restaurant.logoAssetPath, cover: publicMenu.context.restaurant.coverAssetPath, 'product image': product.primaryImageAssetPath };
  for (const [label, path] of Object.entries(publicAssets)) {
    assert.match(String(path), mediaPath, `${label} is a public /media path (got ${JSON.stringify(path)})`);
    const media = await fetch(`${api}${path}`); // no cookie, no Origin header: anyone can load it
    assert.equal(media.status, 200, `${label} is served publicly`);
    assert.match(media.headers.get('content-type') ?? '', /^image\//, `${label} content type`);
    const bytes = Buffer.from(await media.arrayBuffer());
    assert.ok(bytes.length > 100, `${label} has content`);
    const magic = bytes.subarray(0, 4).toString('hex');
    assert.ok(['89504e47', 'ffd8ffe0', 'ffd8ffe1', 'ffd8ffdb', '52494646'].includes(magic), `${label} is a real image (${magic})`);
    // The files are PNG and stored as PNG: the served bytes are the replacement / re-added file, not the first one.
    if (magic === '89504e47') assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], expectedSize[label], `${label} is the file uploaded last`);
  }
  assert.equal(new Set(Object.values(publicAssets)).size, 3, 'logo, cover and product image are three different files');

  // 9d. the UI labels collected above (review and handoff)
  assert.deepEqual(labelGaps, [], `${labelGaps.join('; ')}. Set UX_SKIP_INACTIVE_LABEL_UI=1 to skip this UI check.`);

  // 9e. nothing in the journey produced a server error or an uncaught browser error
  assert.deepEqual(problems, [], 'no 5xx response and no uncaught page error during the journey');

  console.log(`PASS onboarding-v2 REAL journey [${variant}] case ${caseId}: UI mode/package, customer, branding (upload/replace/remove/re-add), `
    + 'branches + ordering preview + WhatsApp choice, menu + product image, review, provisioning, handoff; READY, owner sign-in OK, '
    + `additional branch INACTIVE, logo/cover/product image public under /media; screenshots in ${shotDir}`);
} catch (error) {
  console.error(`FAIL onboarding-v2 REAL journey [${variant}]: ${error?.stack ?? error}`);
  if (problems.length) console.error(`Collected problems: ${JSON.stringify(problems)}`);
  if (page) {
    await page.screenshot({ path: join(shotDir, `${lang}-${viewportName}-FAIL.png`), fullPage: true }).catch(() => undefined);
    console.error(`Failure screenshot: ${join(shotDir, `${lang}-${viewportName}-FAIL.png`)}`);
    console.error(`Page URL at failure: ${page.url()}`);
  }
  process.exitCode = 1;
} finally {
  await browser.close();
}
