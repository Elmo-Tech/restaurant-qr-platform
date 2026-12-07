/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// F2: suggested questions, categories, follow-ups, free-text search, the no-match fallback, and "read-only".
const { test } = require('@playwright/test');
const h = require('./helpers.cjs');
const { expect, msg } = h;

test.afterEach(async () => { await h.stopStub(); });

test('suggested questions and the eight categories are offered before anything is typed', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await expect(panel.getByRole('heading', { name: msg('en', 'help.suggested') })).toBeVisible();
  expect(await panel.locator('[data-help-tray] [data-help-question]').count()).toBe(4);
  await expect(panel.locator('[data-help-topic]')).toHaveCount(8);
  for (const label of ['Menu', 'Products', 'Branches', 'WhatsApp', 'Orders', 'QR codes', 'Design', 'Subscription']) {
    await expect(panel.locator('[data-help-topics]').getByRole('button', { name: label, exact: true })).toBeVisible();
  }
});

test('picking a suggestion shows the question and its answer, with follow-up options', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  const suggestion = panel.locator('[data-help-tray] [data-help-question]').first();
  const questionText = (await suggestion.innerText()).trim();
  await suggestion.click();
  const answer = panel.locator('[data-help-answer]');
  await expect(answer).toHaveCount(1);
  await expect(panel.locator('[role="log"]')).toContainText(questionText);
  // The tray now offers the answer's follow-ups under their own heading.
  await expect(panel.getByRole('heading', { name: msg('en', 'help.followUps') })).toBeVisible();
  const followUp = panel.locator('[data-help-tray] [data-help-question]').first();
  const followUpId = await followUp.getAttribute('data-help-question');
  await followUp.click();
  await expect(h.answerOf(panel, followUpId)).toBeVisible();
});

test('a category lists its questions and each one answers', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await panel.locator('[data-help-topic="whatsapp"]').click();
  const topic = panel.locator('[data-help-topic-answer="whatsapp"]');
  await expect(topic).toBeVisible();
  await expect(topic.locator('[data-help-question]')).toHaveCount(5);
  await topic.locator('[data-help-question="whatsapp.branch-number"]').click();
  const answer = h.answerOf(panel, 'whatsapp.branch-number');
  await expect(answer).toContainText('optional');
  await expect(answer).toContainText('confirm');
});

test('free text: English and Arabic questions find the right answer, whichever language the UI is in', async ({ page, context }) => {
  await h.open(page, context);
  let panel = await h.openPanel(page);
  await h.ask(panel, 'how do I change opening hours?');
  await expect(h.answerOf(panel, 'branches.hours')).toBeVisible();
  await h.ask(panel, 'تفعيل واتساب');
  const arabicQuery = h.answerOf(panel, 'whatsapp.ordering');
  await expect(arabicQuery).toBeVisible();
  // The answer is in the UI language (English here) even though the question was typed in Arabic.
  await expect(arabicQuery).toContainText('WhatsApp ordering');
  await expect(h.searchInput(panel)).toHaveValue('');
  await expect(h.searchInput(panel)).toBeFocused();
});

test('free text in the Arabic UI answers in Arabic', async ({ page, context }) => {
  await h.open(page, context, { locale: 'ar' });
  const panel = await h.openPanel(page, 'ar');
  await h.ask(panel, 'اضافة منتج جديد');
  const answer = h.answerOf(panel, 'products.add');
  await expect(answer).toBeVisible();
  await expect(answer).toContainText('إنشاء ومتابعة');
  await expect(answer).not.toContainText('Create & Continue');
});

test('answering scrolls the conversation only: the dialog header stays in place', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  for (const question of ['opening hours', 'whatsapp number', 'delivery zones']) {
    await h.ask(panel, question);
    expect(await panel.evaluate((el) => el.scrollTop), 'the dialog itself must not scroll').toBe(0);
    await h.inViewport(page, panel.getByRole('heading', { level: 2, name: msg('en', 'help.title') }), 'dialog title');
  }
  // The newest question starts at the top of the conversation view.
  const thread = panel.locator('[data-help-thread]');
  const threadTop = (await thread.boundingBox()).y;
  const lastUser = (await panel.locator('[role="log"] p[dir="auto"]').last().boundingBox()).y;
  expect(lastUser - threadTop).toBeLessThan(24);
});

test('several matches: the best answer first, the others as related questions', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'whatsapp number');
  await expect(panel.locator('[data-help-answer]')).toHaveCount(1);
  await expect(panel.locator('[data-help-related]')).toBeVisible();
  await panel.locator('[data-help-related] [data-help-question]').first().click();
  await expect(panel.locator('[data-help-answer]')).toHaveCount(2);
});

test('no match: a useful fallback with suggestions and topics, focus stays in the box, and the user can recover', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'qwxzv blorptang');
  const fallback = panel.locator('[data-help-fallback]');
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('qwxzv blorptang');
  await expect(fallback).toContainText(msg('en', 'help.fallback.body'));
  await expect(h.searchInput(panel)).toBeFocused();
  expect(await panel.locator('[data-help-tray] [data-help-question]').count()).toBeGreaterThan(0);
  await expect(panel.locator('[data-help-topic]')).toHaveCount(8);
  await panel.locator('[data-help-tray] [data-help-question]').first().click();
  await expect(panel.locator('[data-help-answer]')).toHaveCount(1);
});

test('unrelated and empty input never produce an invented answer', async ({ page, context }) => {
  await h.open(page, context);
  const panel = await h.openPanel(page);
  await h.ask(panel, 'what is the weather in cairo');
  await expect(panel.locator('[data-help-fallback]')).toHaveCount(1);
  await h.ask(panel, '   ');
  await expect(panel.locator('[data-help-fallback]')).toHaveCount(1);
  await expect(panel.locator('[data-help-answer]')).toHaveCount(0);
});

test('hostile text is shown as text: no markup is interpreted and nothing runs', async ({ page, context }) => {
  await h.open(page, context);
  await page.evaluate(() => { window.__helpXss = 0; });
  const panel = await h.openPanel(page);
  await h.ask(panel, '<b>add product</b>');
  await expect(panel.locator('[data-help-answer="products.add"]')).toBeVisible();
  await expect(panel.locator('[role="log"] b')).toHaveCount(0);
  await expect(panel.locator('[role="log"]')).toContainText('<b>add product</b>');

  await h.ask(panel, '<img src=x onerror="window.__helpXss=1"> <script>window.__helpXss=2</script>');
  await expect(panel.locator('[data-help-fallback]')).toBeVisible();
  expect(await panel.locator('img').count()).toBe(0);
  expect(await panel.locator('[role="log"] script').count()).toBe(0);
  expect(await page.evaluate(() => window.__helpXss)).toBe(0);
  await expect(panel.locator('[data-help-fallback]')).toContainText('<script>');
});

test('read-only: asking, browsing and following up send no request to the API', async ({ page, context }) => {
  await h.open(page, context);
  await page.waitForLoadState('networkidle');
  const panel = await h.openPanel(page);
  const apiOrigin = `http://127.0.0.1:${process.env.K2_API_PORT}`;
  const seen = [];
  page.on('request', (request) => { if (request.url().startsWith(apiOrigin)) seen.push(`${request.method()} ${request.url()}`); });
  await h.ask(panel, 'how do I add a branch');
  await expect(panel.locator('[data-help-answer="branches.add"]')).toBeVisible();
  await panel.locator('[data-help-topic="orders"]').click();
  await panel.locator('[data-help-topic-answer="orders"] [data-help-question]').first().click();
  await panel.getByRole('button', { name: msg('en', 'help.startOver') }).click();
  await page.waitForTimeout(500);
  expect(seen).toEqual([]);
});
