/* eslint-disable @typescript-eslint/no-require-imports -- Playwright runs this suite as CommonJS. */
'use strict';
// Phase 5 D3: text zoom, keyboard order and focus visibility, accessible names, reduced motion and chart readability.
const { test, expect } = require('@playwright/test');
const { open, sections, boardRow, BRANCH_MAIN } = require('../dashboard-d2/fixture.cjs');
const { measurePage, stressOrders, LONG_RESTAURANT, LONG_BRANCH_MAIN, LONG_BRANCH_OTHER } = require('./audit.cjs');

let fixture;
test.afterEach(async () => { if (fixture) await fixture.stub.close(); fixture = null; });

const FULL = ['orders.view', 'sessions.view', 'tables.view', 'kitchen.view', 'menu.view', 'menu.manage', 'orders.accept', 'analytics.view', 'tables.manage', 'restaurant.view', 'restaurant.manage'];
const stress = () => ({
  permissions: FULL, allBranches: true, bigNumbers: true, orders: stressOrders(), branches: [LONG_BRANCH_MAIN, LONG_BRANCH_OTHER], restaurant: { name: LONG_RESTAURANT },
  board: [boardRow(7, LONG_BRANCH_MAIN, 1234), boardRow(3, LONG_BRANCH_OTHER, 99), boardRow(12345, BRANCH_MAIN, 0)],
});

async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
}

// ---- 200% text enlargement: rem-based text doubles; nothing may overflow, clip or leave its box ----
for (const [locale, width] of [['en', 390], ['ar', 390], ['en', 768], ['en', 1365], ['ar', 1365]]) {
  test(`${locale} ${width}px at 200% text size: readable, no overflow or clipping, controls still reachable`, async ({ page, context }) => {
    fixture = await open(page, context, { ...stress(), locale, width });
    await settle(page);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await page.waitForTimeout(400);
    const fontPx = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(fontPx).toBeGreaterThanOrEqual(31);
    const found = await measurePage(page, 24, 24);
    expect(found.docOverflow, 'horizontal page overflow').toBeLessThanOrEqual(0);
    expect(found.overflowOut, 'content leaves its box or the viewport').toEqual([]);
    expect(found.clipped, 'clipped text').toEqual([]);
    // The primary urgent entries are still on screen and reachable by scrolling to them.
    const first = sections(page).attention.getByRole('link').first();
    await first.scrollIntoViewIfNeeded();
    await expect(first).toBeVisible();
    const box = await first.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
  });
}

// ---- keyboard: a complete, ordered, visible tab path and no trap ----
const REGION_IDS = ['ops-attention-title', 'ops-actions-title', 'ops-status', 'ops-tables-title', 'ops-recent-title', 'ops-period-title'];

async function tabPath(page) {
  await page.evaluate(() => {
    const heading = document.querySelector('main h1');
    heading.setAttribute('tabindex', '-1');
    heading.focus();
  });
  const stops = [];
  for (let step = 0; step < 90; step++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate((regions) => {
      const el = document.activeElement;
      if (!el || el === document.body) return { outside: true };
      const main = document.querySelector('main');
      if (!main || !main.contains(el)) return { outside: true };
      const style = getComputedStyle(el);
      const ring = style.boxShadow !== 'none' && !/rgba?\(0, 0, 0, 0\)/.test(style.boxShadow.split(' ')[0] ?? '');
      const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
      const section = el.closest('section');
      const labelledBy = section?.getAttribute('aria-labelledby');
      const label = section?.getAttribute('aria-label');
      const region = labelledBy && regions.includes(labelledBy) ? labelledBy : label === 'Restaurant status' || label === 'حالة المطعم' ? 'ops-status' : null;
      const r = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').trim();
      return {
        tag: el.tagName.toLowerCase(), name: name.slice(0, 40), visibleFocus: ring || outline, region,
        inViewportHorizontally: r.left >= -1 && r.right <= document.documentElement.clientWidth + 1,
      };
    }, REGION_IDS);
    if (stop.outside) break;
    stops.push(stop);
  }
  return stops;
}

for (const [locale, width] of [['en', 1365], ['ar', 390]]) {
  test(`${locale} ${width}px keyboard: every stop is visible, named and in hierarchy order; no trap`, async ({ page, context }) => {
    fixture = await open(page, context, { ...stress(), locale, width });
    await settle(page);
    const stops = await tabPath(page);
    expect(stops.length).toBeGreaterThan(10);
    expect(stops.length, 'the path ends (no keyboard trap)').toBeLessThan(90);
    for (const stop of stops) {
      expect(stop.visibleFocus, `focus indicator on ${stop.tag} "${stop.name}"`).toBe(true);
      expect(stop.name, `accessible name on ${stop.tag}`).not.toBe('');
      expect(stop.inViewportHorizontally, `focused ${stop.tag} "${stop.name}" within the viewport width`).toBe(true);
    }
    const order = stops.map((stop) => REGION_IDS.indexOf(stop.region)).filter((index) => index >= 0);
    expect(order.length).toBeGreaterThan(5);
    expect(order, `regions are visited urgent work -> state -> recent -> analytics: ${stops.map((stop) => `${stop.region ?? '-'}:${stop.name}`).join(' | ')}`).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBeGreaterThanOrEqual(5);
  });
}

test('keyboard: Enter on the first urgent entry opens its destination; Shift+Tab walks back', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view'] });
  await settle(page);
  const first = sections(page).attention.getByRole('link').first();
  await first.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/orders\?status=PENDING&sort=oldest$/);
});

test('keyboard: the sold-out dialog opens from the keyboard, holds focus, and Escape returns it', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view', 'menu.view', 'menu.manage'], allBranches: true });
  await settle(page);
  const trigger = sections(page).actions.getByRole('button', { name: 'Mark an item sold out' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)).toBe(true);
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null), 'Tab stays inside the dialog').toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

// ---- names, landmarks, headings ----
test('landmarks, heading levels, section names and switch names are correct (en and ar)', async ({ page, context }) => {
  for (const locale of ['en', 'ar']) {
    if (fixture) await fixture.stub.close();
    fixture = await open(page, context, { ...stress(), locale, width: 1365 });
    await settle(page);
    const facts = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('main h1, main h2, main h3')].map((h) => Number(h.tagName[1]));
      const skipped = levels.some((level, index) => index > 0 && level - levels[index - 1] > 1);
      const unnamedSections = [...document.querySelectorAll('main section')].filter((section) => {
        const id = section.getAttribute('aria-labelledby');
        const label = id ? document.getElementById(id)?.textContent?.trim() : section.getAttribute('aria-label');
        return !label;
      }).length;
      const switches = [...document.querySelectorAll('main [role="switch"]')].map((node) => (node.getAttribute('aria-label') || node.getAttribute('aria-labelledby') || '').trim());
      return {
        mains: document.querySelectorAll('main').length, h1: document.querySelectorAll('main h1').length, skipped, unnamedSections,
        switches, lang: document.documentElement.lang, dir: document.documentElement.dir,
        select: document.querySelector('main select')?.getAttribute('aria-label') ?? null,
        refresh: document.querySelector('main button[aria-label]')?.getAttribute('aria-label') ?? null,
      };
    });
    expect(facts.mains).toBe(1);
    expect(facts.h1).toBe(1);
    expect(facts.skipped, 'heading levels do not skip').toBe(false);
    expect(facts.unnamedSections).toBe(0);
    expect(facts.switches.length).toBeGreaterThan(0);
    expect(facts.switches.every((name) => name !== '')).toBe(true);
    expect(facts.select).toBeTruthy();
    expect(facts.dir).toBe(locale === 'ar' ? 'rtl' : 'ltr');
  }
});

// ---- reduced motion ----
test('reduced motion: refresh spinner and loading skeletons do not animate; with no preference they do', async ({ page, context }) => {
  fixture = await open(page, context, { permissions: ['orders.view', 'analytics.view'], hold: ['list'] });
  await expect(page.locator('main .animate-pulse').first()).toBeVisible();
  const animated = () => page.evaluate(() => [...document.querySelectorAll('main *')].filter((el) => {
    const style = getComputedStyle(el);
    return style.animationName !== 'none' && parseFloat(style.animationDuration) > 0;
  }).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].filter((name) => name.includes('animate')).join('.')}`));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(200);
  expect((await animated()).length, 'animation exists without the preference (the check is meaningful)').toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  expect(await animated(), 'no running animation under prefers-reduced-motion').toEqual([]);
  fixture.stub.release('list');
});

// ---- charts keep large values readable ----
test('chart axes stay inside their chart and show compact figures for very large values', async ({ page, context }) => {
  fixture = await open(page, context, { ...stress(), width: 390 });
  await settle(page);
  const axes = await page.evaluate(() => [...document.querySelectorAll('main .recharts-yAxis-tick-labels')].map((axis) => {
    const chart = axis.closest('.recharts-wrapper').getBoundingClientRect();
    return [...axis.querySelectorAll('text')].map((text) => {
      const r = text.getBoundingClientRect();
      return { label: text.textContent, inside: r.left >= chart.left - 1 && r.right <= chart.right + 1 };
    });
  }));
  expect(axes.length).toBeGreaterThanOrEqual(2);
  for (const labels of axes) {
    expect(labels.length).toBeGreaterThan(1);
    for (const tick of labels) {
      expect(tick.inside, `axis label ${tick.label} inside the chart`).toBe(true);
      expect(tick.label, 'compact figure, no lost digits').toMatch(/^\d+(\.\d)?[KMB]?$/);
      expect(tick.label.length).toBeLessThanOrEqual(5);
    }
  }
});
