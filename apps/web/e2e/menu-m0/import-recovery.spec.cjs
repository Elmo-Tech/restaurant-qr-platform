/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
/**
 * Phase 6A-8: Menu Import approval recovery and job polling (the first browser suite of the import review).
 *
 * UI evidence against the in-memory stub (`seedImport`, `afterWrite`, `hold`, `fail`); it is not evidence about the
 * Backend. The stub mirrors the status rules the screen depends on: approve answers 409 IMPORT_ALREADY_APPROVED /
 * IMPORT_NOT_READY, 422 IMPORT_DRAFT_INCOMPLETE; a job read answers the authoritative status.
 */
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { IMPORT_ID } = require('./stub-api.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

const JOB = /\/menu-imports\/[^/]+$/;
const APPROVE = /\/menu-imports\/[^/]+\/approve$/;
const approves = (stub) => stub.writes().filter((call) => call.method === 'POST' && APPROVE.test(call.path));
const jobReads = (stub) => stub.reads(/\/menu-imports\/[^/]+$/);

const button = (page, key, params, locale = 'en') => page.getByRole('button', { name: msg(locale, key, params), exact: true });
const withoutImages = (page, locale = 'en') => button(page, 'import.images.without', undefined, locale);
const suggest = (page, locale = 'en') => button(page, 'import.images.suggest', undefined, locale);
const refresh = (page, locale = 'en') => button(page, 'import.recovery.refresh', undefined, locale);
const retry = (page, locale = 'en') => button(page, 'import.recovery.retry', undefined, locale);
const recovery = (page, kind) => page.locator(`[data-import-recovery="${kind}"]`);
const backToMenu = (page, locale = 'en') => page.locator('#import-footer').getByRole('link', { name: msg(locale, 'import.recovery.back') });
const status = (page) => page.locator('#import-status');
const priceOf = (page, name) => page.getByRole('listitem').filter({ has: page.locator(`input[value="${name}"]`) }).getByLabel(/^(Price|السعر)/);

test.describe('approval: the outcome is settled from the job status, never guessed', () => {
  test('a normal approval sends one request and finishes with the counts', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    await withoutImages(page).click();
    await expect(page.getByText(msg('en', 'import.approve.done.other', { count: 4 }))).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
    expect(approves(stub)[0].body).toEqual({ productStatus: 'ACTIVE' }); // D7 is pending: the ACTIVE default stays
    expect(stub.importEntry(IMPORT_ID).job.status).toBe('APPROVED');
  });

  test('IMPORT_ALREADY_APPROVED (another tab approved it) ends in the finished state, with its own wording, never an error', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.setImportStatus(IMPORT_ID, 'APPROVED'); // approved elsewhere while this review was open
    await withoutImages(page).click();
    await expect(page.getByText(msg('en', 'import.approve.alreadyDone'))).toBeVisible();
    await expect(h.alerts(page)).toHaveCount(0);
    expect(approves(stub)).toHaveLength(1);
    await expect(page.getByRole('link', { name: msg('en', 'import.approve.viewMenu') })).toBeVisible();
  });

  test('IMPORT_NOT_READY (discarded elsewhere) closes the review: explained, nothing can be written, a way out is offered', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.setImportStatus(IMPORT_ID, 'DISCARDED');
    await withoutImages(page).click();
    const closed = recovery(page, 'closed');
    await expect(closed).toBeVisible();
    await expect(closed).toContainText(msg('en', 'import.recovery.closed.DISCARDED'));
    for (const control of [withoutImages(page), suggest(page), button(page, 'import.discard')]) await expect(control).toBeDisabled();
    await expect(status(page)).toBeDisabled();
    await expect(page.locator('#import-review fieldset')).toHaveAttribute('disabled', ''); // every draft field
    expect(approves(stub)).toHaveLength(1);
    await expect(backToMenu(page)).toHaveAttribute('href', `/staff/restaurants/${h.RESTAURANT_ID}/menu`);
    await closed.getByRole('button', { name: msg('en', 'import.approve.another') }).click();
    await expect(page.locator('#import-file')).toBeVisible(); // the upload stage
  });

  test('a job that failed while the review was open is "closed" too, with the generic explanation', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.setImportStatus(IMPORT_ID, 'FAILED', 'AI_UNAVAILABLE');
    await withoutImages(page).click();
    await expect(recovery(page, 'closed')).toContainText(msg('en', 'import.recovery.closed.default'));
  });

  test('a lost answer after the commit is settled by the status: finished, and the approval is NOT sent again', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.afterWrite('POST', APPROVE, { status: 504, code: 'GATEWAY_TIMEOUT' });
    await withoutImages(page).click();
    await expect(page.getByText(msg('en', 'import.approve.alreadyDone'))).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
    expect(stub.importEntry(IMPORT_ID).job.status).toBe('APPROVED');
  });

  test('a failure that did not commit offers a safe retry of the same approval; edits, image choices and the status survive', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    // a draft edit, a status choice and image selections, all made before the failure
    await priceOf(page, 'Hummus').fill('26.50');
    await priceOf(page, 'Hummus').blur();
    await expect.poll(() => stub.writes().some((call) => call.method === 'PATCH' && /products\//.test(call.path))).toBe(true);
    await status(page).selectOption('INACTIVE');
    await suggest(page).click();
    const withImages = button(page, 'import.images.with', { count: 3 });
    await expect(withImages).toBeEnabled();
    await page.getByRole('checkbox', { name: msg('en', 'import.images.include', { name: 'Falafel' }) }).uncheck();

    stub.fail('POST', APPROVE, { times: 1 }); // 503, nothing committed
    const chosen = button(page, 'import.images.with', { count: 2 });
    await chosen.click();
    await expect(recovery(page, 'retryable')).toBeVisible();
    await expect(recovery(page, 'retryable')).toContainText(msg('en', 'import.recovery.stillReady'));
    // everything is still there
    await expect(priceOf(page, 'Hummus')).toHaveValue('26.50');
    await expect(status(page)).toHaveValue('INACTIVE');
    await expect(page.getByRole('checkbox', { name: msg('en', 'import.images.include', { name: 'Falafel' }) })).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: msg('en', 'import.images.include', { name: 'Hummus' }) })).toBeChecked();
    expect(approves(stub)).toHaveLength(1);

    await retry(page).click();
    await expect(page.getByText(msg('en', 'import.approve.done.other', { count: 4 }))).toBeVisible();
    expect(approves(stub)).toHaveLength(2);
    expect(approves(stub)[1].body).toEqual(approves(stub)[0].body); // exactly the same approval
    expect(approves(stub)[1].body.productStatus).toBe('INACTIVE');
    expect(approves(stub)[1].body.imageSelections).toHaveLength(2);
  });

  test('when the answer is lost AND the status cannot be read, approving stays locked until it can be read', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    await status(page).selectOption('INACTIVE');
    stub.fail('POST', APPROVE, { times: 1 });
    stub.fail('GET', JOB); // the status read fails as well
    await withoutImages(page).click();
    const locked = recovery(page, 'locked');
    await expect(locked).toBeVisible();
    await expect(locked).toContainText(msg('en', 'import.recovery.title'));
    for (const control of [withoutImages(page), suggest(page), button(page, 'import.discard')]) await expect(control).toBeDisabled();
    expect(approves(stub)).toHaveLength(1);

    // Refresh status while the read still fails: still locked, and it says why
    await refresh(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'import.recovery.statusFailed') })).toBeVisible();
    await expect(locked).toBeVisible();
    await expect(withoutImages(page)).toBeDisabled();
    expect(approves(stub)).toHaveLength(1);

    // The status can be read: it says the job is still waiting, so a retry is offered (Refresh never writes)
    stub.clearRules();
    await refresh(page).click();
    await expect(recovery(page, 'retryable')).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
    await expect(status(page)).toHaveValue('INACTIVE');
    await retry(page).click();
    await expect(page.getByText(msg('en', 'import.approve.done.other', { count: 4 }))).toBeVisible();
    expect(approves(stub)).toHaveLength(2);
  });

  test('locked, then Refresh finds the job approved: finished, with no second approval', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.afterWrite('POST', APPROVE, { status: 502, code: 'BAD_GATEWAY' }); // committed, answer lost
    stub.fail('GET', JOB);
    await withoutImages(page).click();
    await expect(recovery(page, 'locked')).toBeVisible();
    stub.clearRules();
    await refresh(page).click();
    await expect(page.getByText(msg('en', 'import.approve.alreadyDone'))).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
  });

  test('"Back to menu" leaves without touching the job: the draft is still waiting for review afterwards', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.fail('POST', APPROVE, { times: 1 });
    stub.fail('GET', JOB);
    await withoutImages(page).click();
    await expect(recovery(page, 'locked')).toBeVisible();
    await backToMenu(page).click();
    await page.waitForURL(new RegExp(`/menu$`));
    expect(stub.importEntry(IMPORT_ID).job.status).toBe('READY_FOR_REVIEW');
    expect(stub.writes().filter((call) => /discard/.test(call.path))).toHaveLength(0);
  });

  test('a double activation sends exactly one approval', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    const parked = stub.hold('POST', APPROVE);
    await withoutImages(page).dblclick();
    await page.waitForTimeout(400);
    expect(parked.parked).toHaveLength(1); // one request reached the server (it is processed at release)
    expect(approves(stub)).toHaveLength(1);
    parked.release();
    await expect(page.getByText(msg('en', 'import.approve.done.other', { count: 4 }))).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
  });

  test('a refusal of authority is mapped through the import wording, keeps the review, and allows a plain retry', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.fail('POST', APPROVE, { status: 403, code: 'PERMISSION_DENIED', times: 1 });
    await withoutImages(page).click();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'import.error.permission') })).toBeVisible();
    await expect(recovery(page, 'locked')).toHaveCount(0);
    await expect(withoutImages(page)).toBeEnabled();
    await withoutImages(page).click();
    await expect(page.getByText(msg('en', 'import.approve.done.other', { count: 4 }))).toBeVisible();
  });

  test('IMPORT_NOT_READY on an edit is settled from the status too (the review closes)', async ({ page, context }) => {
    const stub = await h.openImport(page, context);
    stub.setImportStatus(IMPORT_ID, 'DISCARDED');
    await priceOf(page, 'Hummus').fill('27.00');
    await priceOf(page, 'Hummus').blur();
    await expect(recovery(page, 'closed')).toBeVisible();
  });
});

test.describe('approval recovery in Arabic (RTL)', () => {
  test('the locked state is Arabic, right-to-left, and fits a phone', async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const stub = await h.openImport(page, context, { locale: 'ar' });
    stub.afterWrite('POST', APPROVE, { status: 504, code: 'GATEWAY_TIMEOUT' });
    stub.fail('GET', JOB);
    await withoutImages(page, 'ar').click();
    const locked = recovery(page, 'locked');
    await expect(locked).toContainText(msg('ar', 'import.recovery.title'));
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    expect(await h.noOverflow(page)).toBe(true);
    await expect(refresh(page, 'ar')).toBeVisible();
    stub.clearRules();
    await refresh(page, 'ar').click();
    await expect(page.getByText(msg('ar', 'import.approve.alreadyDone'))).toBeVisible();
    expect(approves(stub)).toHaveLength(1);
  });
});

test.describe('polling while the menu is being read', () => {
  // A fake page clock: the back-off schedule (3 s, 6 s, 12 s, 24 s, 30 s) is stepped, not waited for.
  const open = (page, context, options = {}) =>
    h.openImport(page, context, { importOptions: { status: 'PROCESSING' }, wait: 'none', prepare: (p) => p.clock.install(), ...options });
  const settle = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));

  test('requests never overlap: a slow answer is awaited before the next one is scheduled', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    const parked = stub.hold('GET', JOB);
    await page.clock.fastForward(3_000);
    await expect.poll(() => parked.parked.length).toBe(1);
    await page.clock.fastForward(60_000); // a very slow network: an interval would have stacked 20 requests
    await settle(page);
    expect(parked.parked.length).toBe(1);
    expect(jobReads(stub)).toHaveLength(1); // still the one request
    parked.release();
    await page.clock.fastForward(3_000);
    await expect.poll(() => jobReads(stub).length).toBe(2);
  });

  test('a failing read backs off, stops after the cap, and offers an explicit recovery', async ({ page, context }) => {
    const stub = await open(page, context);
    stub.fail('GET', JOB);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    const reads = () => jobReads(stub).length;
    await page.clock.fastForward(3_000);
    await expect.poll(reads).toBe(1);
    await page.clock.fastForward(3_000); // the next delay is 6 s: nothing yet
    await settle(page);
    expect(reads()).toBe(1);
    await page.clock.fastForward(3_000);
    await expect.poll(reads).toBe(2);
    for (const [wait, count] of [[12_000, 3], [24_000, 4], [30_000, 5]]) {
      await page.clock.fastForward(wait);
      await expect.poll(reads).toBe(count);
    }
    const paused = page.locator('[data-poll-paused]');
    await expect(paused).toBeVisible();
    await expect(paused).toContainText(msg('en', 'import.poll.paused.failures'));
    await page.clock.fastForward(10 * 60_000); // nothing more is requested on its own
    await settle(page);
    expect(reads()).toBe(5);

    // Check again: one immediate read; the job is ready now, the review opens and polling is over.
    stub.clearRules();
    stub.setImportStatus(IMPORT_ID, 'READY_FOR_REVIEW');
    await paused.getByRole('button', { name: msg('en', 'import.poll.check') }).click();
    await expect(page.locator('#import-footer')).toBeVisible();
    const after = reads();
    await page.clock.fastForward(5 * 60_000);
    await settle(page);
    expect(reads()).toBe(after);
  });

  test('a read that can never succeed (the job is gone) pauses at once', async ({ page, context }) => {
    const stub = await open(page, context);
    stub.fail('GET', JOB, { status: 404, code: 'IMPORT_NOT_FOUND' });
    await page.clock.fastForward(3_000);
    await expect(page.locator('[data-poll-paused]')).toBeVisible();
    await expect(h.alerts(page).filter({ hasText: msg('en', 'error.IMPORT_NOT_FOUND') })).toBeVisible();
    await page.clock.fastForward(5 * 60_000);
    await settle(page);
    expect(jobReads(stub)).toHaveLength(1);
  });

  test('one good answer resets the back-off, and a settled job stops the polling', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    await page.clock.fastForward(3_000);
    await expect.poll(() => jobReads(stub).length).toBe(1); // still processing
    stub.setImportStatus(IMPORT_ID, 'FAILED', 'EMPTY_RESULT');
    await page.clock.fastForward(3_000);
    await expect(page.getByText(msg('en', 'import.failed.title'))).toBeVisible();
    const after = jobReads(stub).length;
    await page.clock.fastForward(5 * 60_000);
    await settle(page);
    expect(jobReads(stub).length).toBe(after);
  });

  test('leaving the page ends the polling', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    await page.clock.fastForward(3_000);
    await expect.poll(() => jobReads(stub).length).toBe(1);
    await page.getByRole('link', { name: msg('en', 'menuHub.backMenus') }).click();
    await page.waitForURL(/\/menu$/);
    const after = jobReads(stub).length;
    await page.clock.fastForward(5 * 60_000);
    await settle(page);
    expect(jobReads(stub).length).toBe(after);
  });

  // Stabilization: the overall deadline is a timer of its own, so it holds even when a request never settles.
  test('a request that never settles still ends at the deadline: Check again is offered, nothing more is asked, a late answer is ignored', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    const parked = stub.hold('GET', JOB); // the answer never comes
    await page.clock.fastForward(3_000);
    await expect.poll(() => parked.parked.length).toBe(1);
    await page.clock.fastForward(11 * 60_000); // 11 min 3 s in: still within the 12 minutes
    await settle(page);
    await expect(page.locator('[data-poll-paused]')).toHaveCount(0);
    await page.clock.fastForward(60_000); // the deadline passes while the request is still pending
    const paused = page.locator('[data-poll-paused]');
    await expect(paused).toBeVisible();
    await expect(paused).toContainText(msg('en', 'import.poll.paused.timeout'));
    await expect(paused.getByRole('button', { name: msg('en', 'import.poll.check') })).toBeVisible();
    expect(jobReads(stub)).toHaveLength(1);

    // The request finally answers -- the job is ready by now. The page that gave up does not act on it.
    stub.setImportStatus(IMPORT_ID, 'READY_FOR_REVIEW');
    parked.release();
    await page.clock.fastForward(10 * 60_000);
    await settle(page);
    await expect(paused).toBeVisible();
    await expect(page.locator('#import-footer')).toHaveCount(0);
    expect(jobReads(stub)).toHaveLength(1); // no further request started on its own

    // Check again is a fresh, explicit read: it finds the job ready.
    await paused.getByRole('button', { name: msg('en', 'import.poll.check') }).click();
    await expect(page.locator('#import-footer')).toBeVisible();
  });

  test('Check again after a timeout gets its own full deadline; the answer of the abandoned request is ignored', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    const first = stub.hold('GET', JOB);
    await page.clock.fastForward(3_000);
    await expect.poll(() => first.parked.length).toBe(1);
    await page.clock.fastForward(12 * 60_000);
    const paused = page.locator('[data-poll-paused]');
    await expect(paused).toBeVisible();

    // Restart while the first request is still parked, and keep the new one parked as well.
    const second = stub.hold('GET', JOB);
    first.release(); // answers the first request (processing) after it was abandoned
    await paused.getByRole('button', { name: msg('en', 'import.poll.check') }).click();
    await expect.poll(() => second.parked.length).toBe(1);
    await expect(paused).toHaveCount(0);
    await page.clock.fastForward(11 * 60_000);
    await settle(page);
    await expect(page.locator('[data-poll-paused]')).toHaveCount(0); // the new run is still within its own deadline
    await page.clock.fastForward(61_000);
    await expect(page.locator('[data-poll-paused]')).toBeVisible();
    second.release();
    await settle(page);
  });

  test('leaving the page while a request is pending: its late answer changes nothing and no timer fires afterwards', async ({ page, context }) => {
    const stub = await open(page, context);
    await expect(page.getByText(msg('en', 'import.processing.title'))).toBeVisible();
    const parked = stub.hold('GET', JOB);
    await page.clock.fastForward(3_000);
    await expect.poll(() => parked.parked.length).toBe(1);
    await page.getByRole('link', { name: msg('en', 'menuHub.backMenus') }).click();
    await page.waitForURL(/\/menu$/);
    const after = jobReads(stub).length;
    parked.release();
    await page.clock.fastForward(30 * 60_000);
    await settle(page);
    expect(jobReads(stub).length).toBe(after);
    await expect(page.locator('[data-poll-paused]')).toHaveCount(0);
  });
});
