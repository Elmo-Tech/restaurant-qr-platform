/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
'use strict';
// UI evidence only: these controlled responses do not test Backend authorization or business rules.
const { expect } = require('@playwright/test');
const { createStub, seed, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER } = require('../orders-p41/stub-api.cjs');
const root = `/staff/restaurants/${RESTAURANT_ID}`;
const iso = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

/** A Table Session board row; `pending` orders wait for acceptance. */
function boardRow(number, branch, pending, minutes = 12) {
  return {
    table: { id: `table-${number}`, tableNumber: String(number), status: 'ACTIVE' },
    branch: { id: branch.id, name: branch.name },
    ordering: 'AVAILABLE',
    openSession: {
      id: `session-${number}`, status: 'OPEN', openedAt: iso(minutes), openedVia: 'FIRST_ORDER', closedAt: null, closureReason: null,
      branch: { id: branch.id, name: branch.name }, table: { id: `table-${number}`, tableNumber: String(number) }, currencyCode: 'EGP',
      orderCount: 2, pendingOrderCount: pending, totals: { acceptedTotal: '120.00', pendingTotal: '35.00' },
    },
  };
}

/** Dashboard analytics. `big` uses very large counts and money to stress layouts (D3). */
function metrics(big) {
  const money = (value) => (big ? value : '123.00');
  return {
    range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
    kpis: { revenue: big ? '98765432.10' : '1234.00', totalOrders: big ? 1234567 : 31, averageOrderValue: big ? '1234567.89' : '41.00', activeOrders: big ? 98765 : 4 },
    byType: {
      DINE_IN: { count: big ? 765432 : 12, revenue: big ? '45678901.23' : '500.00' },
      PICKUP: { count: big ? 345678 : 10, revenue: big ? '23456789.01' : '400.00' },
      DELIVERY: { count: big ? 123457 : 9, revenue: big ? '9876543.21' : '334.00' },
    },
    byStatus: { PENDING: 3, ACCEPTED: 4, PREPARING: 2, READY: 6, SERVED: 12, REJECTED: 1, CANCELLED: 2 },
    timing: { acceptanceSeconds: 95, preparationSeconds: 640, readyWaitSeconds: 120, pickupFulfillmentSeconds: 1500, deliveryFulfillmentSeconds: 2700, totalFulfillmentSeconds: 1800 },
    timeSeries: Array.from({ length: 8 }, (_, index) => ({ bucketStart: new Date(Date.UTC(2026, 0, 1, index * 3)).toISOString(), orderCount: big ? 150000 + index * 1000 : 3 + index, revenue: money(big ? String(12000000 + index * 100000) + '.00' : '40.00') })),
    topProducts: [
      { productId: 'p1', name: big ? 'Extra large mixed grill platter with rice, salad, tahini and warm bread for sharing' : 'Koshari', quantity: big ? 456789 : 12, amount: big ? '12345678.90' : '300.00' },
      { productId: 'p2', name: big ? 'كشري مصري تقليدي مع الدقة والشطة والصلصة الحارة وطبق السلطة الكبير' : 'Falafel', quantity: big ? 345678 : 9, amount: big ? '9876543.21' : '180.00' },
      { productId: 'p3', name: 'Tea', quantity: big ? 234567 : 7, amount: big ? '1234567.00' : '70.00' },
    ],
  };
}

const defaultBoard = () => [boardRow(7, BRANCH_MAIN, 2), boardRow(3, BRANCH_OTHER, 1, 30), boardRow(5, BRANCH_MAIN, 0, 50)];

/**
 * Opens the Dashboard as a Membership that holds exactly `permissions` (the role KIND and role NAME are free so a
 * test can prove they change nothing). Orders and Branch filtering come from the shared Orders stub; the board,
 * Restaurant QR, Tables list and Kitchen board are intercepted in the browser.
 */
async function open(page, context, options = {}) {
  const {
    locale = 'en', width = 1365, permissions = ['orders.view'], role = 'WAITER', roleName = 'Floor lead', allBranches = false,
    branches = [BRANCH_MAIN, BRANCH_OTHER], features = {}, board = defaultBoard(), qr = { publicCode: 'fixture-qr', status: 'ACTIVE', slug: null },
    fail = [], path = '',
  } = options;
  const stub = seed(createStub({
    permissions, branches, membership: { role, roleName, allBranches },
    restaurant: { ...(options.restaurant ?? {}), features: { WHATSAPP_ORDERING: false, ...features } },
  }));
  if (options.orders) stub.state.orders.splice(0, stub.state.orders.length, ...options.orders);
  for (const kind of options.hold ?? []) stub.state.held.add(kind);
  await stub.listen(Number(process.env.K2_API_PORT));
  const state = { board, failures: new Set(fail), calls: [] };
  await page.route(`**/api/v1/restaurants/${RESTAURANT_ID}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const p = url.pathname;
    let source;
    if (p.endsWith('/table-sessions/board')) source = 'board';
    else if (p.endsWith('/generic-qr')) source = 'qr';
    else if (p.endsWith('/guest-menu-link')) source = 'guestLink';
    else if (p.endsWith('/dashboard')) source = 'metrics';
    else if (/\/branches\/[^/]+\/tables$/.test(p)) source = 'tables';
    else if (p.endsWith('/kitchen/orders')) source = 'kitchen';
    if (!source || request.method() !== 'GET') return route.continue();
    const branch = url.searchParams.get('branchId') ?? (p.match(/\/branches\/([^/]+)\/tables$/) || [])[1] ?? null;
    state.calls.push({ source, branch, query: url.search });
    const failing = state.failures.has(source);
    let value = [];
    if (source === 'board') value = state.board.filter((row) => !branch || row.branch.id === branch);
    else if (source === 'qr') value = qr;
    else if (source === 'guestLink') value = { publicCode: 'fixture-qr', slug: null };
    else if (source === 'metrics') value = metrics(Boolean(options.bigNumbers));
    else if (source === 'tables') value = [{ id: 'table-1', tableNumber: '1', status: 'ACTIVE' }];
    return route.fulfill({
      status: failing ? 503 : 200, contentType: 'application/json',
      headers: { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' },
      body: JSON.stringify(failing ? { error: { code: 'SERVICE_UNAVAILABLE', message: 'Unavailable' } } : { data: value }),
    });
  });
  await page.setViewportSize({ width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(`${root}${path}`, { timeout: 120_000 });
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  return { stub, state };
}

const sections = (page) => ({
  attention: page.locator('section[aria-labelledby="ops-attention-title"]'),
  actions: page.locator('section[aria-labelledby="ops-actions-title"]'),
  recent: page.locator('section[aria-labelledby="ops-recent-title"]'),
  tables: page.locator('section[aria-labelledby="ops-tables-title"]'),
});

module.exports = { open, sections, root, boardRow, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER };
