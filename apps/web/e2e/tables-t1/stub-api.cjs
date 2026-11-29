/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
/**
 * Tables T1 browser fixture: a small in-memory stand-in for the Backend routes the Staff Tables & QR workspace
 * uses (auth, tables, table QR detail, session board, session list / detail, open, close, order status). It
 * exists only so the real Next.js Tables UI can be driven in a browser without a database. It is NOT evidence
 * about the Backend: permissions, branch scope, transitions and idempotency stay owned by the API and its tests.
 *
 * Every response can be failed or held so a test controls exactly when (and whether) the UI hears back:
 *   state.fail.board / state.fail.detail      answer reads with 503
 *   state.fail.tables                         answer the table list with 503 (Tables T2)
 *   state.mutation = { status, commit }      answer writes with 200 / 409 / 503 / 'drop' (cut mid-response);
 *                                            `commit` applies the write even when the answer is an error
 *   hold(kind)                               park responses of `kind` until release(kind)
 *     kinds: 'board:<branchId>', 'detail:<sessionId>', 'qr:<branchId>', 'mutation'
 */
const http = require('node:http');
const { authContext, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER } = require('../kitchen-k2/stub-api.cjs');

const BRANCHES = [BRANCH_MAIN, BRANCH_OTHER];
const FULL_PERMISSIONS = [
  'tables.view', 'tables.manage', 'sessions.view', 'sessions.open', 'sessions.close', 'orders.view', 'kitchen.update',
];
const READ_ONLY_PERMISSIONS = ['tables.view', 'sessions.view', 'orders.view'];
const OPENED_AT = new Date(Date.now() - 35 * 60_000).toISOString();

function round(orderId, status) {
  return {
    roundNumber: 1,
    order: {
      id: orderId, status, type: 'DINE_IN', createdAt: OPENED_AT, billable: status !== 'PENDING', currencyCode: 'EGP',
      totalAmount: '120.00',
      items: [{ productId: 'p-1', productNameSnapshot: 'Koshari', variantName: null, unitPrice: '120.00', quantity: 1, lineTotal: '120.00', modifiers: [] }],
    },
  };
}

function session(id, branch, table, orderId) {
  return {
    id, status: 'OPEN', openedAt: OPENED_AT, openedVia: 'STAFF', closedAt: null, closureReason: null,
    branch: { id: branch.id, name: branch.name }, table: { id: table.id, tableNumber: table.tableNumber },
    currencyCode: 'EGP', orderCount: 1, pendingOrderCount: 0, totals: { acceptedTotal: '120.00', pendingTotal: '0.00' },
    rounds: [round(orderId, 'ACCEPTED')], events: [], excludedOrderCount: 0,
  };
}

/**
 * @param {{ permissions?: string[], extraMainTables?: number, branches?: object[], restaurant?: object }} options
 *   `branches`: the member's authorized branches (default both); `restaurant`: fields merged into the
 *   `/auth/me` restaurant (e.g. `{ tableOrderingEnabled: false }`). Both were added for Tables T2.
 */
function createStub({ permissions = FULL_PERMISSIONS, extraMainTables = 0, branches = BRANCHES, restaurant = {} } = {}) {
  const tables = [
    { id: 'table-main-1', tableNumber: '1', status: 'ACTIVE', branchId: BRANCH_MAIN.id, ordering: 'AVAILABLE' },
    { id: 'table-main-3', tableNumber: '3', status: 'ACTIVE', branchId: BRANCH_MAIN.id, ordering: 'AVAILABLE' },
    { id: 'table-garden-2', tableNumber: '2', status: 'ACTIVE', branchId: BRANCH_OTHER.id, ordering: 'AVAILABLE' },
  ];
  for (let i = 0; i < extraMainTables; i += 1) {
    tables.push({ id: `table-main-x${i}`, tableNumber: String(10 + i), status: 'ACTIVE', branchId: BRANCH_MAIN.id, ordering: 'AVAILABLE' });
  }
  const sessions = [
    session('session-main', BRANCH_MAIN, tables[0], 'order-main'),
    session('session-garden', BRANCH_OTHER, tables[2], 'order-garden'),
  ];
  const state = {
    permissions, tables, sessions, calls: [], fail: { board: false, detail: false, tables: false },
    mutation: { status: 200, commit: true }, held: new Set(), parked: {},
  };
  const hold = (kind) => state.held.add(kind);
  const release = (kind) => {
    state.held.delete(kind);
    const parked = state.parked[kind] ?? [];
    state.parked[kind] = [];
    parked.forEach((respond) => respond());
  };
  const parkedCount = (kind) => (state.parked[kind] ?? []).length;
  const listItem = (detail) => {
    const item = { ...detail };
    delete item.rounds; delete item.events; delete item.excludedOrderCount;
    return item;
  };
  const openSessionOf = (table) => {
    const found = sessions.find((s) => s.table.id === table.id && s.status === 'OPEN');
    return found ? listItem(found) : null;
  };

  function applyWrite(kind, target, body) {
    if (kind === 'open') {
      const table = tables.find((t) => t.id === body.tableId);
      const branch = BRANCHES.find((b) => b.id === table.branchId);
      const created = session(`session-new-${table.id}`, branch, table, `order-new-${table.id}`);
      created.rounds = []; created.orderCount = 0; created.totals = { acceptedTotal: '0.00', pendingTotal: '0.00' };
      sessions.push(created);
      return created;
    }
    if (kind === 'close') {
      target.status = 'CLOSED'; target.closedAt = new Date().toISOString(); target.closureReason = 'NORMAL';
      tables.find((t) => t.id === target.table.id).ordering = 'CLOSED_BY_STAFF';
      return target;
    }
    target.status = body.status;
    return target;
  }

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => handle(req, res, raw ? JSON.parse(raw) : null));
  });

  function handle(req, res, body) {
    const url = new URL(req.url, 'http://stub');
    state.calls.push({ method: req.method, path: url.pathname, query: url.search, body, at: Date.now() });
    const send = (status, payload) => {
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const data = (value) => send(200, { data: value });
    const unavailable = () => send(503, { error: { code: 'SERVICE_UNAVAILABLE', message: 'Temporarily unavailable' } });
    const later = (kind, respond) => {
      if (!state.held.has(kind)) return respond();
      (state.parked[kind] ??= []).push(respond);
    };
    const base = `/api/v1/restaurants/${RESTAURANT_ID}`;

    if (url.pathname === '/api/v1/auth/me') {
      const context = authContext(state.permissions, branches);
      Object.assign(context.memberships[0].restaurant, restaurant);
      return data(context);
    }

    if (req.method === 'GET' && url.pathname === `${base}/table-sessions/board`) {
      const branchId = url.searchParams.get('branchId');
      return later(`board:${branchId}`, () => {
        if (state.fail.board) return unavailable();
        const branch = BRANCHES.find((b) => b.id === branchId);
        return data(tables.filter((t) => t.branchId === branchId).map((t) => ({
          table: { id: t.id, tableNumber: t.tableNumber, status: t.status },
          branch: { id: branch.id, name: branch.name }, ordering: t.ordering, openSession: openSessionOf(t),
        })));
      });
    }

    const tableRoute = url.pathname.match(new RegExp(`^${base}/branches/([^/]+)/tables(?:/([^/]+))?$`));
    if (req.method === 'GET' && tableRoute) {
      const [, branchId, tableId] = tableRoute;
      const inBranch = tables.filter((t) => t.branchId === branchId);
      if (!tableId) {
        if (state.fail.tables) return unavailable();
        return data(inBranch.map(({ id, tableNumber, status }) => ({ id, tableNumber, status })));
      }
      const table = inBranch.find((t) => t.id === tableId);
      // Same scope rule as the Backend: a table looked up under another branch does not exist.
      if (!table) return send(404, { error: { code: 'TABLE_NOT_FOUND', message: 'Table not found' } });
      return later(`qr:${branchId}`, () => data({
        id: table.id, tableNumber: table.tableNumber, status: table.status,
        qr: { id: `qr-${table.id}`, publicCode: `code-${table.id}`, status: 'ACTIVE' },
      }));
    }

    if (req.method === 'GET' && url.pathname === `${base}/table-sessions`) {
      const branchId = url.searchParams.get('branchId');
      const tableId = url.searchParams.get('tableId');
      return data(sessions
        .filter((s) => (!branchId || s.branch.id === branchId) && (!tableId || s.table.id === tableId))
        .map(listItem));
    }

    const sessionRoute = url.pathname.match(new RegExp(`^${base}/table-sessions/([^/]+)(/close)?$`));
    if (req.method === 'GET' && sessionRoute && !sessionRoute[2]) {
      const found = sessions.find((s) => s.id === sessionRoute[1]);
      return later(`detail:${sessionRoute[1]}`, () => {
        if (state.fail.detail) return unavailable();
        return found ? data(found) : send(404, { error: { code: 'SESSION_NOT_FOUND', message: 'Not found' } });
      });
    }

    const orderRoute = url.pathname.match(new RegExp(`^${base}/orders/([^/]+)/status$`));
    let write = null;
    if (req.method === 'POST' && url.pathname === `${base}/table-sessions`) write = { kind: 'open', target: null };
    if (req.method === 'POST' && sessionRoute?.[2]) write = { kind: 'close', target: sessions.find((s) => s.id === sessionRoute[1]) };
    if (req.method === 'PATCH' && orderRoute) {
      const owner = sessions.find((s) => s.rounds.some((r) => r.order.id === orderRoute[1]));
      const order = owner?.rounds.find((r) => r.order.id === orderRoute[1]).order;
      if (order && order.status !== body.expectedStatus) {
        return later('mutation', () => send(409, { error: { code: 'ORDER_STATUS_CHANGED', message: 'Order status changed' } }));
      }
      write = { kind: 'status', target: order };
    }
    if (write) {
      return later('mutation', () => {
        const { status, commit } = state.mutation;
        let result = null;
        if (status === 200 || commit) result = applyWrite(write.kind, write.target, body);
        // Cut the connection after the response started: closing the socket before any byte instead makes
        // Chromium's network stack resend the request on a new connection by itself, which is not the UI.
        if (status === 'drop') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('{"data":');
          setTimeout(() => res.destroy(), 100);
          return;
        }
        if (status === 409) return send(409, { error: { code: 'CONFLICT', message: 'Someone else changed this session.' } });
        if (status === 503) return unavailable();
        if (write.kind === 'status') return data({ id: write.target.id, status: write.target.status });
        return data(result);
      });
    }

    return send(404, { error: { code: 'NOT_FOUND', message: `No stub route for ${req.method} ${url.pathname}` } });
  }

  return {
    state, hold, release, parkedCount,
    mutations: () => state.calls.filter((call) => call.method === 'POST' || call.method === 'PATCH'),
    reads: (pattern) => state.calls.filter((call) => call.method === 'GET' && pattern.test(call.path + call.query)),
    listen: (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

module.exports = { createStub, session, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER, FULL_PERMISSIONS, READ_ONLY_PERMISSIONS };
