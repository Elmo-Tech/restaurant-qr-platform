/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Playwright fixture. */
'use strict';
// UI evidence only: these controlled responses do not test Backend authorization or business rules.
const { expect } = require('@playwright/test');
const http = require('node:http');
const { authContext } = require('../kitchen-k2/stub-api.cjs');
const { createStub, seedOrders, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER } = require('../orders-p41/stub-api.cjs');
const root = `/staff/restaurants/${RESTAURANT_ID}`;
const permissions = ['orders.view', 'sessions.view', 'tables.view', 'analytics.view'];

function metrics(count) {
  return {
    range: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' },
    kpis: { revenue: count === 0 ? '0.00' : '123.00', totalOrders: count, averageOrderValue: count === 0 ? '0.00' : '41.00', activeOrders: 0 },
    byType: Object.fromEntries(['DINE_IN', 'PICKUP', 'DELIVERY'].map(type => [type, { count: 0, revenue: '0.00' }])),
    byStatus: {}, timing: { acceptanceSeconds: null, preparationSeconds: null, readyWaitSeconds: null,
      pickupFulfillmentSeconds: null, deliveryFulfillmentSeconds: null, totalFulfillmentSeconds: null },
    timeSeries: [], topProducts: [],
  };
}

function ownerStub(access, pairing) {
  const server = http.createServer((req, res) => {
    if (req.headers.origin) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      res.setHeader('access-control-allow-credentials', 'true');
      res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/v1/auth/me') {
      const data = authContext(access, [BRANCH_MAIN, BRANCH_OTHER]);
      Object.assign(data.memberships[0], { role: 'OWNER', roleName: 'Owner', allBranches: true });
      if (pairing) {
        data.memberships[0].restaurant.contact.whatsapp = '+201001234567';
        data.memberships[0].restaurant.whatsappOrderingEnabled = true;
      }
      res.end(JSON.stringify({ data }));
    } else {
      res.writeHead(404).end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
    }
  });
  return {
    listen: port => new Promise(resolve => server.listen(port, '127.0.0.1', resolve)),
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }),
  };
}

async function open(page, context, options = {}) {
  const { locale = 'en', width = 1365, orders = seedOrders(), fail = [], access = permissions, owner = false, todayCount = 3, pairing = false, emptyMetrics = false } = options;
  const stub = owner ? ownerStub(access, pairing) : createStub({ permissions: access });
  await stub.listen(Number(process.env.K2_API_PORT));
  const state = { orders, failures: new Set(fail), denied: new Set(), calls: [], held: new Set(), parked: [] };
  await page.route(`**/api/v1/restaurants/${RESTAURANT_ID}/**`, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (request.method() === 'POST' && path.endsWith('/setup/visibility')) {
      state.calls.push({ source: 'setup-visibility', method: 'POST' });
      return route.fulfill({ status: 403, contentType: 'application/json', headers: { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' }, body: JSON.stringify({ error: { code: 'PERMISSION_DENIED', message: 'Forbidden' } }) });
    }
    if (pairing && request.method() === 'POST' && path.endsWith('/whatsapp-tracking/connect')) {
      state.calls.push({ source: 'pair', method: 'POST' });
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' }, body: JSON.stringify({ data: { connected: false, state: 'NOT_CONNECTED', number: null, qrCode: null, qrText: 'fixture-pairing-code' } }) });
    }
    let source;
    if (path.endsWith('/orders')) source = 'orders';
    else if (path.endsWith('/table-sessions/board')) source = 'board';
    else if (path.endsWith('/generic-qr')) source = 'qr';
    else if (path.endsWith('/setup')) source = 'setup';
    else if (path.endsWith('/whatsapp-tracking/connection')) source = 'connection';
    else if (path.endsWith('/whatsapp-tracking/today')) source = 'today';
    else if (path.endsWith('/dashboard')) source = url.searchParams.get('range') === 'today' || url.searchParams.get('range') === 'last7' ? 'current' : 'previous';
    if (!source || request.method() !== 'GET') return route.continue();
    const branch = url.searchParams.get('branchId');
    const call = { source, branch, query: url.search, method: request.method() };
    state.calls.push(call);
    let value;
    if (source === 'orders') value = state.orders.filter(row => !branch || row.branch.id === branch).map(row => ({
      id: row.id, createdAt: row.createdAt, status: row.status, type: row.type, branch: row.branch,
      table: row.table, customer: row.customer, deliveryZoneName: row.delivery?.zoneName ?? null,
      currencyCode: row.currencyCode, totalAmount: row.totalAmount, itemCount: row.items.length,
    }));
    else if (source === 'board') value = [];
    else if (source === 'qr') value = { publicCode: 'fixture-qr', status: 'ACTIVE', slug: null };
    else if (source === 'setup') value = { enrolled: true, hidden: false, completed: false, owner: true, canReview: true, steps: [] };
    else if (source === 'connection') value = { connected: !pairing, state: pairing ? 'NOT_CONNECTED' : 'CONNECTED', number: null, qrCode: null, qrText: null };
    else if (source === 'today') value = { count: todayCount, total: todayCount === 0 ? '0.00' : '20.00', currencyCode: 'EGP' };
    else value = metrics(source === 'current' ? (emptyMetrics ? 0 : url.searchParams.get('range') === 'last7' ? 82 : branch === BRANCH_OTHER.id ? 73 : 31) : 10);
    const status = state.denied.has(source) ? 403 : state.failures.has(source) ? 503 : 200;
    const payload = status === 200 ? { data: value } : { error: { code: status === 403 ? 'PERMISSION_DENIED' : 'SERVICE_UNAVAILABLE', message: 'Unavailable' } };
    if (state.held.has(`${source}:${branch || 'all'}`)) {
      await new Promise(resolve => state.parked.push({ source, branch, resolve }));
    }
    await route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': process.env.K2_WEB_ORIGIN, 'access-control-allow-credentials': 'true' }, body: JSON.stringify(payload) }).catch(() => {});
    call.finished = true;
  });
  await page.setViewportSize({ width, height: 900 });
  await context.addCookies([{ name: 'staff_ui_locale', value: locale, url: process.env.K2_WEB_ORIGIN }]);
  await page.goto(root, { timeout: 120_000 });
  await expect(page.locator('html')).toHaveAttribute('dir', locale === 'ar' ? 'rtl' : 'ltr');
  const release = (source, branch = null) => {
    state.held.delete(`${source}:${branch || 'all'}`);
    for (const item of state.parked.filter(item => item.source === source && item.branch === branch)) item.resolve();
    state.parked = state.parked.filter(item => item.source !== source || item.branch !== branch);
  };
  return { state, stub, release };
}

module.exports = { open, root, BRANCH_MAIN, BRANCH_OTHER };
