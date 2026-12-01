/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
const { test, expect } = require('@playwright/test');
const { open } = require('./fixture.cjs');
let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });

test('WhatsApp connection failure is independent of metrics, and Retry recovers', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access: ['orders.view', 'analytics.view', 'restaurant.view'], fail: ['connection'] });
  const panel = page.getByRole('region', { name: 'Verified WhatsApp orders' });
  await expect(panel).toContainText('Connection: Not verified · Unavailable');
  await expect(panel).toContainText('20.00');
  fixture.state.failures.delete('connection');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel).toContainText('Connection: Connected');
  await expect(panel.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('WhatsApp visibility refresh clears previously successful metrics on denial', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access: ['orders.view', 'analytics.view', 'restaurant.view'] });
  const panel = page.getByRole('region', { name: 'Verified WhatsApp orders' });
  await expect(panel).toContainText('20.00');
  fixture.state.denied.add('today');
  const before = fixture.state.calls.filter(call => call.source === 'today').length;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => fixture.state.calls.filter(call => call.source === 'today').length).toBeGreaterThan(before);
  await expect(panel).toContainText('Metrics: Unavailable');
  await expect(panel).not.toContainText('20.00');
  await expect(panel).toContainText('Connection: Connected');
});

test('failed refresh suppresses a previously empty WhatsApp count', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access: ['orders.view', 'analytics.view', 'restaurant.view'], todayCount: 0 });
  const panel = page.getByRole('region', { name: 'Verified WhatsApp orders' });
  await expect(panel).toContainText('No received orders today');
  fixture.state.failures.add('today');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(panel).toContainText('Metrics: Update failed — previous data');
  await expect(panel).not.toContainText('No received orders today');
  await expect(panel).not.toContainText('0.00');
  fixture.state.failures.delete('today');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel).toContainText('No received orders today');
});

test('pairing QR is removed and controls disabled when connection access is revoked', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, pairing: true, access: ['orders.view', 'analytics.view', 'restaurant.view', 'restaurant.manage'] });
  const card = page.locator('#whatsapp-connection');
  const generate = card.getByRole('button', { name: 'Generate pairing QR' });
  await expect(generate).toBeEnabled();
  const refreshed = page.waitForResponse(response => response.url().endsWith('/whatsapp-tracking/connection') && response.status() === 200);
  await generate.click();
  await refreshed;
  await expect(card.getByRole('img', { name: 'WhatsApp pairing QR' })).toBeVisible();
  fixture.state.denied.add('connection');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(card).toContainText('Connection status unknown');
  await expect(card.getByRole('img', { name: 'WhatsApp pairing QR' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Generate pairing QR' })).toBeDisabled();
  expect(fixture.state.calls.filter(call => call.source === 'pair')).toHaveLength(1);
});

test('analytics-only full-branch access reads metrics without requesting connection', async ({ page, context }) => {
  fixture = await open(page, context, { owner: true, access: ['orders.view', 'analytics.view'] });
  const panel = page.getByRole('region', { name: 'Verified WhatsApp orders' });
  await expect(panel).toContainText('20.00');
  await expect(panel).not.toContainText('Connection:');
  expect(fixture.state.calls.some(call => call.source === 'today')).toBe(true);
  expect(fixture.state.calls.filter(call => call.source === 'connection')).toEqual([]);
});

test('without analytics permission WhatsApp tracking is not requested', async ({ page, context }) => {
  fixture = await open(page, context, { access: ['orders.view'] });
  await expect(page.locator('section[aria-labelledby="ops-recent-title"] a[href*="order=order-ready-3"]')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Verified WhatsApp orders' })).toHaveCount(0);
  expect(fixture.state.calls.filter(call => ['connection', 'today'].includes(call.source))).toEqual([]);
});
