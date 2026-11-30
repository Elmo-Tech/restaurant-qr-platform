import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

// Exercise the actual SessionDrawer handlers with controlled asynchronous API responses.
// This is a small hook renderer, not a browser: it does not test DOM, focus or layout.
const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = readFileSync(new URL('../../app/staff/restaurants/[restaurantId]/tables/SessionDrawer.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const transitionsSource = readFileSync(new URL('../orders/transitions.ts', import.meta.url), 'utf8');
const transitionsModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(transitionsSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: transitionsModule, exports: transitionsModule.exports });
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
// A rejection that is consumed only when the drawer reads it, without an unhandled-rejection report meanwhile.
const failing = (message) => { const promise = Promise.reject(Error(message)); promise.catch(() => {}); return promise; };
const detail = (status = 'PENDING') => ({
  id: 'session-a', status: 'OPEN', openedAt: '2026-01-01T00:00:00Z', openedVia: 'STAFF',
  closedAt: null, closureReason: null, branch: { id: 'branch-a', name: 'Branch A' },
  table: { id: 'table-a', tableNumber: '1' }, currencyCode: 'EGP', orderCount: 1,
  pendingOrderCount: status === 'PENDING' ? 1 : 0,
  totals: { acceptedTotal: '0.00', pendingTotal: '10.00' }, excludedOrderCount: 0, events: [],
  rounds: [{ roundNumber: 1, order: { id: 'order-a', status, type: 'DINE_IN', createdAt: '2026-01-01T00:00:00Z', billable: false, currencyCode: 'EGP', totalAmount: '10.00', items: [] } }],
});

function mount({ reads, write, closeWrite, permissions = ['orders.accept'], canClose = true }) {
  const slots = [];
  let cursor = 0;
  let first = true;
  const effects = [];
  const cleanups = [];
  const calls = { read: 0, write: 0, close: 0, concurrent: 0, maxConcurrent: 0, readArgs: [] };
  const intervals = new Map();
  const timeouts = new Map();
  let timerId = 0;
  const listeners = new Map();
  const doc = {
    activeElement: null, visibilityState: 'visible', body: {},
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) ?? []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== fn)); },
  };
  const win = {
    setInterval(fn, ms) { intervals.set(++timerId, { fn, ms }); return timerId; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn, ms) { timeouts.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout(id) { timeouts.delete(id); },
  };
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], (value) => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn, deps) { cursor++; if (first || deps === undefined) effects.push(fn); },
  };
  class ApiError extends Error { constructor(code) { super(code); this.code = code; } }
  const sessionsApi = {
    async getSession(...args) {
      const current = reads[calls.read++];
      calls.readArgs.push(args);
      if (current === undefined) throw Error('unexpected session read');
      calls.maxConcurrent = Math.max(calls.maxConcurrent, ++calls.concurrent);
      try { return await current; } finally { calls.concurrent--; }
    },
    async closeSession(...args) { calls.close++; if (!closeWrite) throw Error('unexpected close'); return closeWrite(...args); },
  };
  const ordersApi = { async updateOrderStatus(...args) { calls.write++; return write(...args); } };
  const components = new Proxy({}, { get: (_, name) => String(name) });
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const fakeRequire = (name) => {
    if (name === 'react') return hooks;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
    if (name.endsWith('/table-sessions/api')) return sessionsApi;
    if (name.endsWith('/orders/api')) return ordersApi;
    if (name.endsWith('/orders/transitions')) return transitionsModule.exports;
    if (name.endsWith('/api/errors')) return { ApiError };
    if (name.endsWith('/menu/error-message')) return { describeError: (e) => e.message, isUnauthenticatedError: () => false, redirectToLogin: () => {} };
    if (name.endsWith('/i18n/client')) return { useStaffI18n: () => ({ t: (key, params) => (params ? `${key}|${Object.values(params).join(',')}` : key), tp: (key) => key, formatDateTime: String, formatTime: () => '14:02' }) };
    if (name.endsWith('/table-sessions/use-now')) return { useNow: () => 0, minutesBetween: () => 0 };
    if (name === './SessionBadges') return { ...components, useDurationLabel: () => String };
    return components;
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { exports: module.exports, module, require: fakeRequire, queueMicrotask, document: doc, window: win, AbortSignal, HTMLElement: class {} });
  const props = { restaurantId: 'restaurant-a', sessionId: 'session-a', boardBranchId: 'branch-a', boardFresh: true, isBoardFresh: () => props.boardFresh, onMutationStart: () => true, onMutationEnd: () => {}, caps: { canView: true, canClose, canOpen: false, canRejectOrders: false }, permissions, canViewOrders: true, onClose() {} };
  function render() {
    cursor = 0;
    const tree = module.exports.SessionDrawer(props);
    first = false;
    while (effects.length) { const cleanup = effects.shift()(); if (typeof cleanup === 'function') cleanups.push(cleanup); }
    return tree;
  }
  function find(tree, predicate) {
    if (tree == null || typeof tree !== 'object') return [];
    if (Array.isArray(tree)) return tree.flatMap((child) => find(child, predicate));
    return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
  }
  return {
    calls, render, find, props, ApiError,
    /** Fires the poll interval exactly as the timer would. */
    poll() { for (const { fn } of [...intervals.values()]) fn(); },
    pollIntervals: () => [...intervals.values()].map((item) => item.ms),
    /** Fires pending one-shot timers (the "slow background read" promotion). */
    slow() { for (const [id, { fn }] of [...timeouts]) { timeouts.delete(id); fn(); } },
    pendingTimeouts: () => [...timeouts.values()].map((item) => item.ms),
    setVisibility(value) { doc.visibilityState = value; for (const fn of listeners.get('visibilitychange') ?? []) fn(); },
    listenerCount: (type) => (listeners.get(type) ?? []).length,
    unmount() { while (cleanups.length) cleanups.pop()(); },
  };
}

function mountHistory(read) {
  const historySource = readFileSync(new URL('../../app/staff/restaurants/[restaurantId]/tables/SessionHistoryPanel.tsx', import.meta.url), 'utf8');
  const js = ts.transpileModule(historySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const slots = [];
  const effects = [];
  let cursor = 0;
  let first = true;
  const hooks = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useCallback(fn) { cursor++; return fn; },
    useEffect(fn) { cursor++; if (first) effects.push(fn); },
  };
  const jsx = (type, props) => ({ type, props: props ?? {} });
  const components = new Proxy({}, { get: (_, name) => String(name) });
  const fakeRequire = (name) => {
    if (name === 'react') return hooks;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
    if (name.endsWith('/table-sessions/api')) return { listSessions: () => read };
    if (name.endsWith('/i18n/client')) return { useStaffI18n: () => ({ t: (key) => key, formatDateTime: String }) };
    if (name.endsWith('/table-sessions/use-now')) return { useNow: () => 0, minutesBetween: () => 0 };
    if (name.endsWith('/menu/error-message')) return { describeError: (e) => e.message, isUnauthenticatedError: () => false, redirectToLogin() {} };
    if (name === './SessionBadges') return { useDurationLabel: () => String };
    return components;
  };
  const module = { exports: {} };
  vm.runInNewContext(js, { exports: module.exports, module, require: fakeRequire, queueMicrotask });
  const props = { restaurantId: 'restaurant-a', branches: [{ id: 'branch-a', name: 'A' }, { id: 'branch-b', name: 'B' }], initialBranchId: 'branch-a', tableFilter: null, refreshKey: 0, onClearTableFilter() {}, onOpenSession() {} };
  function render() {
    cursor = 0;
    const tree = module.exports.SessionHistoryPanel(props);
    first = false;
    while (effects.length) effects.shift()();
    return tree;
  }
  function find(tree, predicate) {
    if (tree == null || typeof tree !== 'object') return [];
    if (Array.isArray(tree)) return tree.flatMap((child) => find(child, predicate));
    return [...(predicate(tree) ? [tree] : []), ...find(tree.props?.children, predicate)];
  }
  return { render, find };
}

test('branch and status switches immediately invalidate an in-flight history response', async () => {
  for (const [id, value] of [['past-branch', 'branch-b'], ['past-status', 'CLOSED']]) {
    const oldRead = deferred();
    const app = mountHistory(oldRead.promise);
    const tree = app.render();
    await tick();
    const select = app.find(tree, (node) => node.type === 'Select' && node.props.id === id)[0];
    assert.ok(select);
    select.props.onChange({ target: { value } });
    oldRead.resolve([detail()]); await tick();
    const after = app.render();
    assert.equal(app.find(after, (node) => node.type === 'li').length, 0, `${id} must not show rows from the old scope`);
  }
});

test('failed reconciliation after an uncertain order write disables actions until a successful read', async () => {
  const reread = deferred();
  let submitted;
  const app = mount({ reads: [Promise.resolve(detail()), reread.promise, Promise.resolve(detail('ACCEPTED'))], write: async (...args) => { submitted = args; throw Error('connection lost'); } });
  app.render(); await tick();
  let tree = app.render();
  let round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.ok(round);
  const transition = round.props.onTransition('ACCEPTED');
  // Repeat before a render: the request must be synchronously guarded.
  round.props.onTransition('ACCEPTED');
  await tick();
  assert.equal(app.calls.write, 1);
  assert.equal(submitted[2].expectedStatus, 'PENDING');
  assert.equal(submitted[2].status, 'ACCEPTED');
  reread.reject(Error('read failed'));
  await transition; await tick();
  tree = app.render();
  round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.equal(round.props.disabled, true, 'unverified order actions must remain disabled');
  const retry = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'common.retry')[0];
  assert.ok(retry, 'the failed read must offer a read-only retry');
  retry.props.onClick(); await tick();
  tree = app.render();
  round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.equal(round.props.disabled, false);
  assert.equal(round.props.round.order.status, 'ACCEPTED');
  assert.equal(app.calls.write, 1, 'retry must never repeat the write');
});

test('unknown close outcome and failed read cannot cause a duplicate close', async () => {
  const reread = deferred();
  const app = mount({ reads: [Promise.resolve(detail()), reread.promise, Promise.resolve({ ...detail(), status: 'CLOSED' })], write: async () => {}, closeWrite: async () => { throw Error('connection lost'); } });
  app.render(); await tick();
  let tree = app.render();
  const close = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close')[0];
  close.props.onClick();
  tree = app.render();
  const dialog = app.find(tree, (node) => node.type === 'CloseSessionDialog')[0];
  assert.ok(dialog);
  dialog.props.onConfirm('KEEP');
  dialog.props.onConfirm('KEEP');
  await tick();
  assert.equal(app.calls.close, 1);
  reread.reject(Error('read failed')); await tick();
  tree = app.render();
  const staleClose = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close')[0];
  assert.equal(staleClose.props.disabled, true);
  const retry = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'common.retry')[0];
  assert.ok(retry);
  retry.props.onClick(); await tick();
  assert.equal(app.calls.close, 1, 'retry must never repeat the close');
  assert.equal(app.find(app.render(), (node) => node.type === 'Button' && node.props.children === 'sessions.action.close').length, 0);
});

test('late retry results cannot replace newer session truth', async () => {
  const older = deferred();
  const newer = deferred();
  const app = mount({ reads: [Promise.reject(Error('initial read failed')), older.promise, newer.promise], write: async () => {} });
  app.render(); await tick();
  const tree = app.render();
  const retry = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'common.retry')[0];
  assert.ok(retry);
  retry.props.onClick();
  retry.props.onClick();
  newer.resolve(detail('ACCEPTED')); await tick();
  older.resolve(detail('PENDING')); await tick();
  const round = app.find(app.render(), (node) => node.type === 'RoundActions')[0];
  assert.equal(round.props.round.order.status, 'ACCEPTED');
  assert.equal(app.calls.write, 0);
});

test('a stale branch board disables session and order actions even with fresh session detail', async () => {
  const app = mount({ reads: [Promise.resolve(detail())], write: async () => {} });
  app.props.boardFresh = false;
  app.render(); await tick();
  const tree = app.render();
  const round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.equal(round.props.disabled, true);
  const close = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close')[0];
  assert.equal(close.props.disabled, true);
  round.props.onTransition('ACCEPTED');
  assert.equal(app.calls.write, 0);
});

test('a session from another branch cannot be mutated from the selected board', async () => {
  const app = mount({ reads: [Promise.resolve(detail())], write: async () => {}, closeWrite: async () => {} });
  app.props.boardBranchId = 'branch-b';
  app.render(); await tick();
  let tree = app.render();
  const round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.equal(round.props.disabled, true);
  const close = app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close')[0];
  assert.equal(close.props.disabled, true);
  await round.props.onTransition('ACCEPTED');
  // Simulate a stale event handler even though the close control is disabled.
  close.props.onClick();
  tree = app.render();
  const dialog = app.find(tree, (node) => node.type === 'CloseSessionDialog')[0];
  if (dialog) dialog.props.onConfirm('KEEP');
  await tick();
  assert.equal(app.calls.write, 0);
  assert.equal(app.calls.close, 0);
});

test('READY emphasis and order deep link follow session truth, capability and branch', async () => {
  const app = mount({ reads: [Promise.resolve(detail('READY'))], write: async () => {} });
  app.render(); await tick();
  let tree = app.render();
  assert.equal(app.find(tree, (node) => node.type === 'article' && node.props['data-ready-order'] === 'true').length, 1);
  const links = (value) => app.find(value, (node) => node.props?.children === 'sessions.detail.viewOrder');
  assert.equal(links(tree)[0].props.href, '/staff/restaurants/restaurant-a/orders?order=order-a');
  app.props.canViewOrders = false;
  assert.equal(links(app.render()).length, 0);
  app.props.canViewOrders = true;
  app.props.boardBranchId = 'branch-b';
  assert.equal(links(app.render()).length, 0);

  const pending = mount({ reads: [Promise.resolve(detail('PENDING'))], write: async () => {} });
  pending.render(); await tick();
  tree = pending.render();
  assert.equal(pending.find(tree, (node) => node.type === 'article' && node.props['data-ready-order'] === 'true').length, 0);
  assert.equal(links(tree).length, 0);
});

test('READY delivery transition cannot skip dispatch and uses expectedStatus', async () => {
  const delivery = detail('READY');
  delivery.rounds[0].order.type = 'DELIVERY';
  let submitted;
  const app = mount({ reads: [Promise.resolve(delivery), Promise.resolve(delivery)], permissions: ['orders.markServed'], write: async (...args) => { submitted = args; } });
  app.render(); await tick();
  const round = app.find(app.render(), (node) => node.type === 'RoundActions')[0];
  round.props.onTransition('SERVED');
  assert.equal(app.calls.write, 0);
  round.props.onTransition('OUT_FOR_DELIVERY');
  await tick();
  assert.equal(app.calls.write, 1);
  assert.equal(submitted[2].expectedStatus, 'READY');
  assert.equal(submitted[2].status, 'OUT_FOR_DELIVERY');
});

test('missing Orders access hides actions and rejects direct transition attempts', async () => {
  for (const reason of ['missing orders.view', 'missing Orders entitlement']) {
    const app = mount({ reads: [Promise.resolve(detail('READY'))], permissions: ['orders.markServed'], write: async () => {} });
    app.props.canViewOrders = false;
    app.render(); await tick();
    const round = app.find(app.render(), (node) => node.type === 'RoundActions')[0];
    assert.equal(round.props.permissions.length, 0, reason);
    round.props.onTransition('SERVED');
    assert.equal(app.calls.write, 0, reason);
  }
});

test('Tables page passes the Orders page capability including its entitlement', () => {
  const page = readFileSync(new URL('../../app/staff/restaurants/[restaurantId]/tables/page.tsx', import.meta.url), 'utf8');
  const capability = readFileSync(new URL('../orders/capabilities.ts', import.meta.url), 'utf8');
  assert.match(page, /canViewOrders=\{canViewOrders\(membership\)\}/);
  const accessSource = readFileSync(new URL('../entitlements/access.ts', import.meta.url), 'utf8');
  const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const access = { exports: {} };
  vm.runInNewContext(compile(accessSource), { module: access, exports: access.exports });
  const orders = { exports: {} };
  vm.runInNewContext(compile(capability), { module: orders, exports: orders.exports, require: () => access.exports });
  const membership = (permissions, features) => ({ permissions, restaurant: { features } });
  assert.equal(orders.exports.canViewOrders(membership(['orders.markServed'], { TABLE_ORDERING: true })), false);
  assert.equal(orders.exports.canViewOrders(membership(['orders.view'], { TABLE_ORDERING: false, DASHBOARD_ORDERING: false })), false);
  assert.equal(orders.exports.canViewOrders(membership(['orders.view'], { TABLE_ORDERING: true, DASHBOARD_ORDERING: false })), true);
});

test('read-only capabilities are passed to rounds and do not expose session close', async () => {
  const app = mount({ reads: [Promise.resolve(detail())], write: async () => { throw Error('unexpected write'); }, permissions: [], canClose: false });
  app.render(); await tick();
  const tree = app.render();
  const round = app.find(tree, (node) => node.type === 'RoundActions')[0];
  assert.deepEqual(round.props.permissions, []);
  assert.equal(app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close').length, 0);
  // Even a direct invocation cannot bypass the per-transition permission guard.
  await round.props.onTransition('ACCEPTED');
  assert.equal(app.calls.write, 0);
});

const updatedText = (app, tree) => app.find(tree, (node) => node.props?.['data-testid'] === 'session-drawer-updated')[0]?.props.children;
const actions = (app, tree) => ({
  round: app.find(tree, (node) => node.type === 'RoundActions')[0],
  close: app.find(tree, (node) => node.type === 'Button' && node.props.children === 'sessions.action.close')[0],
});

test('the open session polls every 15s only while visible, and re-reads when the tab becomes visible', async () => {
  const app = mount({ reads: [Promise.resolve(detail()), Promise.resolve(detail('ACCEPTED')), Promise.resolve(detail('READY'))], write: async () => {} });
  app.render(); await tick();
  assert.deepEqual(app.pollIntervals(), [15_000]);
  assert.equal(app.listenerCount('visibilitychange'), 1);
  assert.equal(app.calls.read, 1);
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'PENDING');
  app.poll(); await tick();
  assert.equal(app.calls.read, 2);
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'ACCEPTED', 'an external change shows without reopening');
  app.setVisibility('hidden');
  app.poll(); await tick();
  assert.equal(app.calls.read, 2, 'no polling while the tab is hidden');
  app.setVisibility('visible'); await tick();
  assert.equal(app.calls.read, 3, 'becoming visible reads again');
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'READY');
  assert.equal(app.calls.write + app.calls.close, 0, 'a refresh never calls a mutation');
});

test('every detail read is bounded by a 10s abort signal', async () => {
  const app = mount({ reads: [Promise.resolve(detail()), Promise.resolve(detail())], write: async () => {} });
  app.render(); await tick();
  app.poll(); await tick();
  assert.equal(app.calls.readArgs.length, 2);
  for (const args of app.calls.readArgs) assert.ok(args[2]?.signal instanceof AbortSignal, 'getSession receives { signal }');
  const source = readFileSync(new URL('../../app/staff/restaurants/[restaurantId]/tables/SessionDrawer.tsx', import.meta.url), 'utf8');
  assert.match(source, /SESSION_READ_TIMEOUT_MS = 10_000/);
  assert.match(source, /AbortSignal\.timeout\(SESSION_READ_TIMEOUT_MS\)/);
});

test('reads are single-flight: a poll or visibility refresh while a read is in flight is skipped', async () => {
  const slow = deferred();
  const app = mount({ reads: [Promise.resolve(detail()), slow.promise], write: async () => {} });
  app.render(); await tick();
  app.poll(); app.poll(); app.setVisibility('visible');
  await tick();
  assert.equal(app.calls.read, 2, 'exactly one background read is started');
  app.poll(); app.setVisibility('visible'); await tick();
  assert.equal(app.calls.read, 2);
  slow.resolve(detail('ACCEPTED')); await tick();
  assert.equal(app.calls.maxConcurrent, 1);
  assert.equal(app.calls.read, 2, 'skipped ticks are not queued');
});

test('a reconcile read during an in-flight read queues exactly one fresh read behind it', async () => {
  const poll = deferred();
  const queued = deferred();
  const app = mount({ reads: [Promise.reject(Error('initial failed')), poll.promise, queued.promise], write: async () => {} });
  app.render(); await tick();
  app.poll(); await tick();
  assert.equal(app.calls.read, 2);
  const retry = app.find(app.render(), (n) => n.type === 'Button' && n.props.children === 'common.retry')[0];
  retry.props.onClick(); retry.props.onClick(); retry.props.onClick(); await tick();
  assert.equal(app.calls.read, 2, 'nothing runs concurrently');
  poll.resolve(detail('ACCEPTED')); await tick();
  assert.equal(app.calls.read, 3, 'exactly one queued read ran after the in-flight one');
  queued.resolve(detail('READY')); await tick();
  assert.equal(app.calls.read, 3);
  assert.equal(app.calls.maxConcurrent, 1);
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'READY');
});

test('a background refresh is skipped, not queued, while a write is running', async () => {
  const write = deferred();
  const app = mount({ reads: [Promise.resolve(detail()), Promise.resolve(detail('ACCEPTED'))], write: () => write.promise });
  app.render(); await tick();
  const round = app.find(app.render(), (n) => n.type === 'RoundActions')[0];
  const transition = round.props.onTransition('ACCEPTED');
  await tick();
  assert.equal(app.calls.write, 1);
  app.poll(); app.setVisibility('visible'); await tick();
  assert.equal(app.calls.read, 1, 'no refresh while the write is in progress');
  write.resolve(); await transition; await tick();
  assert.equal(app.calls.read, 2, 'only the write\'s own reconcile read ran; the skipped ticks were not queued');
  assert.equal(app.calls.write, 1);
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'ACCEPTED');
});

test('a background refresh is skipped while the close or summary dialog is open', async () => {
  const app = mount({ reads: [Promise.resolve(detail()), Promise.resolve(detail('ACCEPTED'))], write: async () => {}, closeWrite: async () => {} });
  app.render(); await tick();
  let tree = app.render();
  actions(app, tree).close.props.onClick();
  tree = app.render();
  const dialog = app.find(tree, (n) => n.type === 'CloseSessionDialog')[0];
  assert.ok(dialog);
  // Synchronous: no render between the click and the tick is needed.
  app.poll(); app.setVisibility('visible'); await tick();
  assert.equal(app.calls.read, 1, 'the open confirmation is never disrupted by a read');
  assert.ok(app.find(app.render(), (n) => n.type === 'CloseSessionDialog')[0], 'the dialog is still mounted');
  dialog.props.onClose();
  app.render();
  app.poll(); await tick();
  assert.equal(app.calls.read, 2, 'polling resumes after the dialog closes');

  const summary = mount({ reads: [Promise.resolve(detail()), Promise.resolve(detail())], write: async () => {} });
  summary.render(); await tick();
  const open = summary.find(summary.render(), (n) => n.type === 'Button' && n.props.children === 'sessions.action.summary')[0];
  open.props.onClick();
  summary.poll(); await tick();
  assert.equal(summary.calls.read, 1);
  assert.equal(summary.find(summary.render(), (n) => n.type === 'BillPrintDialog').length, 1);
});

test('a failed background refresh keeps the detail, disables actions and shows Retry; success re-enables', async () => {
  const app = mount({ reads: [Promise.resolve(detail()), failing('network down'), failing('still down'), Promise.resolve(detail('ACCEPTED'))], write: async () => {}, closeWrite: async () => {} });
  app.render(); await tick();
  let tree = app.render();
  assert.equal(updatedText(app, tree), 'sessions.detail.updatedAt|14:02');
  assert.equal(actions(app, tree).round.props.disabled, false);
  app.poll(); await tick();
  tree = app.render();
  assert.equal(actions(app, tree).round.props.round.order.status, 'PENDING', 'the last detail stays on screen');
  assert.equal(actions(app, tree).round.props.disabled, true);
  assert.equal(actions(app, tree).close.props.disabled, true);
  assert.equal(updatedText(app, tree), 'sessions.detail.notUpToDate|14:02');
  assert.ok(app.find(tree, (n) => n.type === 'Button' && n.props.children === 'common.retry')[0]);
  await actions(app, tree).round.props.onTransition('ACCEPTED');
  assert.equal(app.calls.write, 0, 'a stale detail refuses actions');
  app.poll(); await tick(); // still failing: stays stale and never becomes actionable
  assert.equal(actions(app, app.render()).round.props.disabled, true);
  app.poll(); await tick();
  tree = app.render();
  assert.equal(actions(app, tree).round.props.disabled, false);
  assert.equal(actions(app, tree).round.props.round.order.status, 'ACCEPTED');
  assert.equal(updatedText(app, tree), 'sessions.detail.updatedAt|14:02');
  assert.equal(app.find(tree, (n) => n.type === 'Button' && n.props.children === 'common.retry').length, 0);
  assert.equal(app.calls.write + app.calls.close, 0, 'no mutation was ever replayed');
});

test('a background read refuses stale clicks but only shows the disabled/refreshing state when it is slow', async () => {
  const slow = deferred();
  const app = mount({ reads: [Promise.resolve(detail()), slow.promise], write: async () => {} });
  app.render(); await tick();
  app.poll(); await tick();
  let tree = app.render();
  assert.deepEqual(app.pendingTimeouts(), [1_000]);
  assert.equal(actions(app, tree).round.props.disabled, false, 'a fast poll does not flicker the actions');
  assert.equal(app.find(tree, (n) => n.type === 'Alert' && n.props.variant === 'info').length, 0);
  await actions(app, tree).round.props.onTransition('ACCEPTED');
  assert.equal(app.calls.write, 0, 'a click spanning a read is refused');
  app.slow();
  tree = app.render();
  assert.equal(actions(app, tree).round.props.disabled, true, 'a slow read disables actions and says so');
  assert.equal(app.find(tree, (n) => n.type === 'Alert' && n.props.variant === 'info').length, 1);
  slow.resolve(detail()); await tick();
  tree = app.render();
  assert.equal(actions(app, tree).round.props.disabled, false);
  assert.equal(app.pendingTimeouts().length, 0, 'the slow timer is cleared when the read settles');
  await actions(app, tree).round.props.onTransition('ACCEPTED');
  assert.equal(app.calls.write, 1);
});

test('a refresh that lands after the drawer unmounted is discarded', async () => {
  const slow = deferred();
  const app = mount({ reads: [Promise.resolve(detail()), slow.promise], write: async () => {} });
  const loaded = [];
  app.props.onDetailLoaded = (value) => loaded.push(value.rounds[0].order.status);
  app.render(); await tick();
  assert.deepEqual(loaded, ['PENDING']);
  app.poll(); await tick();
  app.unmount();
  slow.resolve(detail('READY')); await tick();
  assert.deepEqual(loaded, ['PENDING'], 'the late poll response must not be applied');
  assert.equal(app.find(app.render(), (n) => n.type === 'RoundActions')[0].props.round.order.status, 'PENDING');
});
