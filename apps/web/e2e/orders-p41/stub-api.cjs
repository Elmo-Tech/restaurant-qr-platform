/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS test fixture. */
'use strict';
/**
 * Orders P4.1 browser fixture: a small in-memory stand-in for the Backend routes the Staff Orders workspace uses
 * (`GET /auth/me`, order list, order detail, `PATCH .../orders/:id/status`). It exists only so the real Next.js
 * Orders UI can be driven in a browser without a database. It is NOT evidence about the Backend: it mirrors the
 * CHECK ORDER of `OrdersService.updateOrderStatus` and the transition table of `order-transitions.ts` so the UI
 * receives realistic error shapes, but the API and its own tests stay the authority on those rules.
 *
 * Routes (all under `/api/v1`; envelopes `{data}` / `{error:{code,message,details?}}`):
 *   GET   /auth/me                              permissions, branches and restaurant fields are configurable
 *   GET   /restaurants/:id/orders               `?branchId=&status=`; scope = the member's branches (a foreign
 *                                              branchId only narrows, so it yields []); createdAt DESC (id DESC on ties)
 *   GET   /restaurants/:id/orders/:orderId      OrderDetail incl. items + statusHistory; out of scope -> 404 ORDER_NOT_FOUND
 *   PATCH /restaurants/:id/orders/:orderId/status   body {expectedStatus,status}; returns a full OrderDetail.
 *         Check order (as the real service): 403 PERMISSION_DENIED without `orders.view` (route guard) ->
 *         404 ORDER_NOT_FOUND (missing / out of branch scope) -> 409 ORDER_INVALID_TRANSITION (no rule from the
 *         CURRENT status for the order's type; DINE_IN/PICKUP READY->SERVED, DELIVERY READY->OUT_FOR_DELIVERY->SERVED)
 *         -> 403 PERMISSION_DENIED (the rule's permission) -> 409 ORDER_STATUS_CHANGED {details.currentStatus}
 *         (expectedStatus != current) -> apply + append a statusHistory event.
 *   GET list/detail also answer 403 PERMISSION_DENIED without `orders.view`.
 *
 * Controls (every call is recorded in `state.calls` as {method,path,query,body,at}; once answered it also carries
 *   `answer: {status, code, at}`, even if the client had already given up on it):
 *   hold(kind) / release(kind) / parkedCount(kind)   park responses of `kind` until release(kind)
 *     kinds: 'list' (every list request), 'list:<branchId>' (list requests with that branchId param),
 *            'detail:<orderId>', 'mutation'
 *     Reads are decided when they ARRIVE (a held list answers with the snapshot taken at arrival, so a test can make
 *     a genuinely stale response by changing state while it is parked). A held mutation is processed (all checks and
 *     the write) when it is RELEASED, the same as the T1 fixture: the write is applied at release time, and
 *     `moveExternally` between arrival and release makes it fail the expectedStatus check like a real hung request.
 *   state.fail.list / state.fail.detail = true         answer those reads with 503
 *   state.mutation = { status, commit }                status: 200 | 409 | 503 | 'drop' (cut mid-response), default 200;
 *                                                      `commit` applies the write even when the answer is an error.
 *     The faithful check pipeline runs first and its own error (404 / 409 / 403) wins; only a request that passed
 *     every check reaches this switch. A forced 409 answers ORDER_STATUS_CHANGED with the order's status at that
 *     moment (the new status when `commit` applied it).
 *   moveExternally(orderId, status)                    another waiter changed the status: sets it and appends a
 *                                                      history event, with no checks and no call recorded
 *   setPermissions(list) / setBranches(list)           change the member's permissions / authorized branches
 *   mutations()                                        recorded PATCH (and any POST) calls, with `body`
 *   reads(pattern)                                     recorded GET calls whose `path + query` match the regexp
 *   seed(stub) (module export)                         fill the stub with the default fixture, see `seedOrders`
 */
const http = require('node:http');
const { authContext, RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER } = require('../kitchen-k2/stub-api.cjs');

const BRANCHES = [BRANCH_MAIN, BRANCH_OTHER];
const ORDER_FLOW_PERMISSIONS = ['orders.view', 'orders.accept', 'orders.reject', 'orders.cancel', 'orders.markServed', 'kitchen.update'];
const READ_ONLY_PERMISSIONS = ['orders.view'];

const ORDER_STATUSES = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'SERVED', 'REJECTED', 'CANCELLED'];

/** `apps/api/src/orders/order-transitions.ts`, including the type-aware DELIVERY hop. */
const TRANSITIONS = {
  PENDING: [['ACCEPTED', 'orders.accept'], ['REJECTED', 'orders.reject']],
  ACCEPTED: [['PREPARING', 'kitchen.update'], ['CANCELLED', 'orders.cancel']],
  PREPARING: [['READY', 'kitchen.update'], ['CANCELLED', 'orders.cancel']],
  READY: [['SERVED', 'orders.markServed']],
  OUT_FOR_DELIVERY: [], SERVED: [], REJECTED: [], CANCELLED: [],
};
function findRule(from, to, type) {
  let rules = TRANSITIONS[from] ?? [];
  if (type === 'DELIVERY' && from === 'READY') rules = [['OUT_FOR_DELIVERY', 'orders.markServed']];
  if (type === 'DELIVERY' && from === 'OUT_FOR_DELIVERY') rules = [['SERVED', 'orders.markServed']];
  const rule = rules.find(([target]) => target === to);
  return rule ? { to: rule[0], permission: rule[1] } : null;
}

const iso = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const money = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const DEFAULT_ITEMS = [['Koshari', 12000, 1], ['Mint lemonade', 4500, 2]];
// Plausible lifecycle path to each status, per type (no REJECTED / CANCELLED branches are seeded by default).
function pathTo(status, type) {
  const base = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'];
  if (status === 'SERVED') return type === 'DELIVERY' ? [...base, 'OUT_FOR_DELIVERY', 'SERVED'] : [...base, 'SERVED'];
  const index = base.indexOf(status);
  if (index >= 0) return base.slice(0, index + 1);
  if (status === 'OUT_FOR_DELIVERY') return [...base, 'OUT_FOR_DELIVERY'];
  return ['PENDING', status];
}

/**
 * One stored order (the OrderDetail shape, plus nothing else). `minutesAgo` sets createdAt; the default status
 * history walks the normal lifecycle with evenly spaced events from creation until now.
 */
function makeOrder({
  id, status, type = 'DINE_IN', minutesAgo = 10, branch = BRANCH_MAIN, table = null, customer = null, delivery = null,
  items = DEFAULT_ITEMS, deliveryFeeCents = 0, history = null,
}) {
  // `items`: [name, unitCents, quantity, modifiers?] -- `modifiers` are the snapshotted {groupName, optionName, priceAdjustment}.
  const lines = items.map(([name, unitCents, quantity, modifiers = []], index) => ({
    productId: `product-${index + 1}`, productNameSnapshot: name, variantName: null, unitPrice: money(unitCents), quantity,
    discountAmount: '0.00', lineTotal: money(unitCents * quantity), modifiers,
  }));
  const subtotal = items.reduce((sum, [, unitCents, quantity]) => sum + unitCents * quantity, 0);
  const steps = pathTo(status, type);
  const events = history ?? steps.map((step, index) => ({
    previousStatus: index === 0 ? null : steps[index - 1], newStatus: step,
    transitionedAt: iso(minutesAgo - ((minutesAgo - 1) * index) / Math.max(steps.length - 1, 1)),
  }));
  return {
    id, createdAt: iso(minutesAgo), status, type,
    restaurant: { id: RESTAURANT_ID, name: 'Wayta Test Kitchen' },
    branch: { id: branch.id, name: branch.name }, table, customer, delivery,
    subtotalAmount: money(subtotal), deliveryFee: money(deliveryFeeCents), discountTotal: '0.00',
    currencyCode: 'EGP', totalAmount: money(subtotal + deliveryFeeCents),
    items: lines, statusHistory: events,
  };
}

const tableOf = (number) => ({ id: `table-main-${number}`, tableNumber: String(number) });

/**
 * Default fixture. Ids are stable; ages differ so every sort is deterministic (newest first):
 *   order-pending-1            PENDING          PICKUP   3 min   Main     (customer)
 *   order-ready-3              READY            DINE_IN  9 min   Main     table 3
 *   order-ready-delivery-2     READY            DELIVERY 14 min  Garden   (customer + address)
 *   order-ready-pickup-1       READY            PICKUP   18 min  Main     (customer)
 *   order-accepted-1           ACCEPTED         DINE_IN  21 min  Main     table 4
 *   order-ready-2              READY            DINE_IN  25 min  Main     table 2
 *   order-ready-delivery-1     READY            DELIVERY 33 min  Main     (customer + address)
 *   order-ready-1              READY            DINE_IN  42 min  Main     table 1
 *   order-ofd-1                OUT_FOR_DELIVERY DELIVERY 55 min  Main
 *   order-served-1             SERVED           DINE_IN  90 min  Main     table 5
 */
function seedOrders() {
  const mona = { name: 'Mona Adel', phone: '+201001234567', notes: 'Please include extra napkins.' };
  const omar = { name: 'Omar Fathy', phone: '+201112223334', notes: null };
  const hana = { name: 'Hana Said', phone: '+201223334445', notes: null };
  const khaled = { name: 'Khaled Nabil', phone: '+201555666777', notes: null };
  const address = (zoneName) => ({ zoneName, address: '12 Nile Street', building: '4', floor: '2', apartment: '7', landmark: 'Next to the pharmacy' });
  return [
    makeOrder({ id: 'order-pending-1', status: 'PENDING', type: 'PICKUP', minutesAgo: 3, customer: khaled }),
    makeOrder({ id: 'order-ready-3', status: 'READY', minutesAgo: 9, table: tableOf(3) }),
    makeOrder({ id: 'order-ready-delivery-2', status: 'READY', type: 'DELIVERY', minutesAgo: 14, branch: BRANCH_OTHER, customer: hana, delivery: address('Garden Zone'), deliveryFeeCents: 2500 }),
    makeOrder({ id: 'order-ready-pickup-1', status: 'READY', type: 'PICKUP', minutesAgo: 18, customer: mona }),
    makeOrder({ id: 'order-accepted-1', status: 'ACCEPTED', minutesAgo: 21, table: tableOf(4) }),
    makeOrder({ id: 'order-ready-2', status: 'READY', minutesAgo: 25, table: tableOf(2) }),
    makeOrder({ id: 'order-ready-delivery-1', status: 'READY', type: 'DELIVERY', minutesAgo: 33, customer: omar, delivery: address('Downtown'), deliveryFeeCents: 3000 }),
    makeOrder({ id: 'order-ready-1', status: 'READY', minutesAgo: 42, table: tableOf(1) }),
    makeOrder({ id: 'order-ofd-1', status: 'OUT_FOR_DELIVERY', type: 'DELIVERY', minutesAgo: 55, customer: omar, delivery: address('Downtown'), deliveryFeeCents: 3000 }),
    makeOrder({ id: 'order-served-1', status: 'SERVED', minutesAgo: 90, table: tableOf(5) }),
  ];
}

/** Replaces the stub's orders with the default fixture (fresh objects each call). */
function seed(stub) {
  stub.state.orders.splice(0, stub.state.orders.length, ...seedOrders());
  return stub;
}

/**
 * @param {{ permissions?: string[], branches?: object[], restaurant?: object, orders?: object[], membership?: object }} options
 *   `branches`: the member's authorized branches (default both); `restaurant`: fields merged into the `/auth/me`
 *   restaurant (e.g. `{ features: {...}, tableOrderingEnabled: false }`); `orders`: initial stored orders (default none);
 *   `membership`: fields merged into the `/auth/me` Membership (`role`, `roleName`, `allBranches`).
 */
function createStub({ permissions = ORDER_FLOW_PERMISSIONS, branches = BRANCHES, restaurant = {}, orders = [], membership = {} } = {}) {
  const state = {
    permissions: [...permissions], branches: [...branches], orders: [...orders], calls: [],
    fail: { list: false, detail: false }, mutation: { status: 200, commit: true }, held: new Set(), parked: {},
  };
  const hold = (kind) => state.held.add(kind);
  const release = (kind) => {
    state.held.delete(kind);
    const parked = state.parked[kind] ?? [];
    state.parked[kind] = [];
    parked.forEach((respond) => respond());
  };
  const parkedCount = (kind) => (state.parked[kind] ?? []).length;
  const inScope = (order) => state.branches.some((branch) => branch.id === order.branch.id);
  const find = (orderId) => state.orders.find((order) => order.id === orderId);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const listItem = (order) => ({
    id: order.id, createdAt: order.createdAt, status: order.status, type: order.type, branch: { ...order.branch },
    table: order.table ? { ...order.table } : null,
    customer: order.type !== 'DINE_IN' && order.customer ? { name: order.customer.name, phone: order.customer.phone } : null,
    deliveryZoneName: order.type === 'DELIVERY' ? order.delivery?.zoneName ?? null : null,
    currencyCode: order.currencyCode, totalAmount: order.totalAmount, itemCount: order.items.length,
  });
  const record = (order, status) => {
    order.statusHistory.push({ previousStatus: order.status, newStatus: status, transitionedAt: new Date().toISOString() });
    order.status = status;
  };
  const moveExternally = (orderId, status) => {
    const order = find(orderId);
    if (!order) throw new Error(`moveExternally: unknown order ${orderId}`);
    record(order, status);
  };

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'content-type');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = { malformed: raw }; }
      handle(req, res, body);
    });
  });

  function handle(req, res, body) {
    const url = new URL(req.url, 'http://stub');
    const call = { method: req.method, path: url.pathname, query: url.search, body, at: Date.now() };
    state.calls.push(call);
    const send = (status, payload) => {
      // What this request was finally answered with (also when the client has already gone): { status, code }.
      call.answer = { status, code: payload?.error?.code ?? null, at: Date.now() };
      if (res.destroyed || res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const data = (value) => send(200, { data: value });
    const error = (status, code, message, details) => send(status, { error: { code, message, ...(details ? { details } : {}) } });
    const unavailable = () => error(503, 'SERVICE_UNAVAILABLE', 'Temporarily unavailable');
    const denied = () => error(403, 'PERMISSION_DENIED', 'You do not have permission to perform this action.');
    const notFound = () => error(404, 'ORDER_NOT_FOUND', 'Order not found.');
    const later = (kind, respond) => {
      if (!state.held.has(kind)) return respond();
      (state.parked[kind] ??= []).push(respond);
      return undefined;
    };
    const base = `/api/v1/restaurants/${RESTAURANT_ID}`;

    if (url.pathname === '/api/v1/auth/me') {
      const context = authContext(state.permissions, state.branches);
      // Optional Membership overrides (role, roleName, allBranches) for suites that exercise custom roles.
      Object.assign(context.memberships[0], membership);
      const target = context.memberships[0].restaurant;
      const { features, ...rest } = restaurant;
      Object.assign(target, rest);
      if (features) target.features = { ...target.features, ...features };
      return data(context);
    }

    const canView = state.permissions.includes('orders.view');

    if (req.method === 'GET' && url.pathname === `${base}/orders`) {
      if (!canView) return denied();
      const branchId = url.searchParams.get('branchId');
      const status = url.searchParams.get('status');
      // Decided at arrival: a parked response is the snapshot of this moment.
      let respond;
      if (state.fail.list) respond = unavailable;
      else {
        const rows = state.orders
          .filter((order) => inScope(order) && (!branchId || order.branch.id === branchId) && (!status || order.status === status))
          .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1))
          .map(listItem);
        respond = () => data(rows);
      }
      const kind = branchId && state.held.has(`list:${branchId}`) ? `list:${branchId}` : 'list';
      return later(kind, respond);
    }

    const orderRoute = url.pathname.match(new RegExp(`^${base}/orders/([^/]+)(/status)?$`));
    if (req.method === 'GET' && orderRoute && !orderRoute[2]) {
      if (!canView) return denied();
      const orderId = orderRoute[1];
      let respond;
      if (state.fail.detail) respond = unavailable;
      else {
        const found = find(orderId);
        const snapshot = found && inScope(found) ? clone(found) : null;
        respond = () => (snapshot ? data(snapshot) : notFound());
      }
      return later(`detail:${orderId}`, respond);
    }

    if (req.method === 'PATCH' && orderRoute?.[2]) {
      if (!canView) return denied();
      const orderId = orderRoute[1];
      // The whole request is processed when it is released (the write is applied at release time).
      return later('mutation', () => {
        const order = find(orderId);
        if (!order || !inScope(order)) return notFound();
        const target = body?.status;
        const expected = body?.expectedStatus;
        if (!ORDER_STATUSES.includes(target) || !ORDER_STATUSES.includes(expected)) {
          return error(400, 'VALIDATION_ERROR', 'Invalid status change request.');
        }
        const rule = findRule(order.status, target, order.type);
        if (!rule) return error(409, 'ORDER_INVALID_TRANSITION', 'This status change is not allowed from the Order’s current status.');
        if (!state.permissions.includes(rule.permission)) return denied();
        if (order.status !== expected) {
          return error(409, 'ORDER_STATUS_CHANGED', 'This Order was already updated by someone else.', { currentStatus: order.status });
        }
        const { status, commit } = state.mutation;
        if (status === 200 || commit) record(order, target);
        // Cut the connection after the response started: closing the socket before any byte instead makes
        // Chromium's network stack resend the request on a new connection by itself, which is not the UI.
        if (status === 'drop') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('{"data":');
          setTimeout(() => res.destroy(), 100);
          return undefined;
        }
        if (status === 409) return error(409, 'ORDER_STATUS_CHANGED', 'This Order was already updated by someone else.', { currentStatus: order.status });
        if (status === 503) return unavailable();
        return data(clone(order));
      });
    }

    return error(404, 'NOT_FOUND', `No stub route for ${req.method} ${url.pathname}`);
  }

  return {
    state, hold, release, parkedCount, moveExternally,
    setPermissions: (list) => { state.permissions = [...list]; },
    setBranches: (list) => { state.branches = [...list]; },
    mutations: () => state.calls.filter((call) => call.method === 'POST' || call.method === 'PATCH'),
    reads: (pattern) => state.calls.filter((call) => call.method === 'GET' && pattern.test(call.path + call.query)),
    listen: (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

module.exports = {
  createStub, seed, seedOrders, makeOrder, findRule,
  RESTAURANT_ID, BRANCH_MAIN, BRANCH_OTHER, ORDER_FLOW_PERMISSIONS, READ_ONLY_PERMISSIONS,
};
