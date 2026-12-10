import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const panelPath = resolve(here, '../../app/staff/restaurants/[restaurantId]/dashboard/WhatsappOrdersPanel.tsx');
const compile = path => ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
function load(code, require) {
  const exports = {};
  vm.runInNewContext(code, { exports, require, Date, Error, Number, AbortController });
  return exports;
}
const state = load(compile(resolve(here, 'd1-state.ts')), () => { throw new Error('Unexpected import'); });

function setup({ ignoreAbort = false } = {}) {
  const slots = [], effects = [], pending = [], timers = new Map(), listeners = new Map();
  let index = 0, timerId = 0, connectionListener;
  const document = { visibilityState: 'visible', addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const window = { setTimeout: fn => { const id = ++timerId; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id), setInterval: fn => { const id = ++timerId; timers.set(id, fn); return id; }, clearInterval: id => timers.delete(id) };
  class ApiError extends Error { constructor(status) { super('denied'); this.status = status; } }
  const react = {
    useState(initial) { const slot = index++; if (!(slot in slots)) slots[slot] = typeof initial === 'function' ? initial() : initial; return [slots[slot], update => { slots[slot] = typeof update === 'function' ? update(slots[slot]) : update; }]; },
    useRef(initial) { const slot = index++; return slots[slot] ??= { current: initial }; },
    useEffect(fn, deps) { const slot = index++; if (!slots[slot] || deps.some((dep, i) => dep !== slots[slot].deps[i])) effects.push(() => { slots[slot]?.cleanup?.(); slots[slot] = { deps, cleanup: fn() }; }); },
  };
  const jsx = (type, props) => ({ type, props });
  const apiFetch = (path, options) => new Promise((res, rej) => {
    const request = { path, signal: options.signal, resolve: value => res({ data: value }), reject: rej };
    pending.push(request);
    if (!ignoreAbort) options.signal.addEventListener('abort', () => rej(new Error('aborted')));
  });
  const getDashboardConnection = (id, signal) => apiFetch(`/restaurants/${id}/whatsapp-tracking/connection`, { signal }).then(response => response.data);
  const getToday = (id, options) => apiFetch(`/restaurants/${id}/whatsapp-tracking/today`, options).then(response => response.data);
  const imports = { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../../../../../lib/whatsapp-tracking/api': { getToday }, '../../../../../lib/api/errors': { ApiError }, '../../../../../lib/i18n/client': { useStaffI18n: () => ({ locale: 'en' }) }, '../../../../../lib/whatsapp-tracking/d1-state': state, '../../../../../lib/whatsapp-tracking/d1-get-connection': { getDashboardConnection, subscribeDashboardConnection: (_id, listener) => { connectionListener = listener; return () => { connectionListener = undefined; }; } } };
  const exports = {};
  vm.runInNewContext(compile(panelPath), { exports, require: path => { assert.ok(path in imports, path); return imports[path]; }, window, document, Date, Error, Number, AbortController });
  const render = (restaurantId = 'a', canReadConnection = true) => { index = 0; const tree = exports.WhatsappOrdersPanel({ restaurantId, canReadConnection }); while (effects.length) effects.shift()(); return tree; };
  return { render, pending, timers, listeners, document, ApiError, notifyConnection: pending => connectionListener?.(pending) };
}
const connection = (connected = true) => ({ connected, state: connected ? 'CONNECTED' : 'NOT_CONNECTED', number: null, qrCode: null, qrText: null });
const today = count => ({ count, total: '20.00', currencyCode: 'EGP' });
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : text(node.props?.children);
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('analytics-only access reads metrics without connection status or connection GET', async () => {
  const s = setup();
  s.render('a', false);
  assert.equal(s.pending.length, 1);
  assert.match(s.pending[0].path, /\/today$/);
  s.pending[0].resolve(today(7));
  await flush();
  const result = text(s.render('a', false));
  assert.match(result, /7/);
  assert.doesNotMatch(result, /Connection:|Not verified/);
  s.render('a', true);
  assert.equal(s.pending.length, 3);
  assert.match(s.pending[1].path, /\/connection$/);
});

test('pairing holds connection status uncertain and delays connection reads until it settles', async () => {
  const s = setup();
  s.render();
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(3));
  await flush();
  s.notifyConnection(true);
  assert.match(text(s.render()), /Updating — previous data/);
  s.listeners.get('visibilitychange')();
  assert.equal(s.pending.filter(request => request.path.endsWith('/connection')).length, 1);
  s.notifyConnection(false);
  assert.equal(s.pending.filter(request => request.path.endsWith('/connection')).length, 2);
  s.pending.at(-1).resolve(connection(false));
  await flush();
  assert.match(text(s.render()), /Not connected/);
});

test('not-configured is hidden only for a successful empty metrics read', async () => {
  const s = setup();
  s.render();
  s.pending[0].resolve({ ...connection(false), state: 'NOT_CONFIGURED' });
  s.pending[1].resolve(today(0));
  await flush();
  assert.equal(s.render(), null);
  [...s.timers.values()][0]();
  assert.equal(s.render(), null);
  s.pending[2].reject(new Error('offline'));
  s.pending[3].resolve(today(0));
  await flush();
  const result = text(s.render());
  assert.match(result, /Not configured/);
  assert.match(result, /Update failed — previous data/);
});

test('not-configured never masks a non-zero count or a failed/denied metrics read', async () => {
  const notConfigured = { ...connection(false), state: 'NOT_CONFIGURED' };
  const nonZero = setup();
  nonZero.render();
  nonZero.pending[0].resolve(notConfigured);
  nonZero.pending[1].resolve(today(4));
  await flush();
  const shown = text(nonZero.render());
  assert.match(shown, /Not configured/);
  assert.match(shown, /4/);

  for (const status of [500, 403]) {
    const s = setup();
    s.render();
    s.pending[0].resolve(notConfigured);
    s.pending[1].reject(status === 403 ? new s.ApiError(403) : new Error('offline'));
    await flush();
    const result = text(s.render());
    assert.notEqual(s.render(), null);
    assert.match(result, /Unavailable/);
    assert.doesNotMatch(result, /No received orders today/);
  }
});

test('a noncooperative timeout fails visibly without overlapping or publishing its late result', async () => {
  const s = setup({ ignoreAbort: true });
  s.render('a', false);
  [...s.timers.values()][0]();
  await flush();
  assert.match(text(s.render('a', false)), /Unavailable/);
  s.listeners.get('visibilitychange')();
  assert.equal(s.pending.length, 1);
  s.pending[0].resolve(today(88));
  await flush();
  assert.doesNotMatch(text(s.render('a', false)), /88/);
  assert.equal(s.pending.length, 2);
  s.pending[1].resolve(today(3));
  await flush();
  assert.match(text(s.render('a', false)), /3/);
});

test('sources independently load, fail, retain stale values and recover without overlap', async () => {
  const s = setup();
  s.render();
  assert.deepEqual(s.pending.map(r => r.path.split('/').at(-1)), ['connection', 'today']);
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(3));
  await flush();
  assert.match(text(s.render()), /Connected/);
  assert.match(text(s.render()), /3/);
  assert.match(text(s.render()), /Last successful:/);
  // Poll twice while requests are pending: only one read per source is in flight.
  [...s.timers.values()][0]();
  [...s.timers.values()][0]();
  assert.equal(s.pending.length, 4);
  s.pending[2].reject(new Error('offline'));
  s.pending[3].resolve(today(0));
  await flush();
  const result = text(s.render());
  assert.match(result, /Update failed — previous data/);
  assert.match(result, /No received orders today/);
  assert.match(result, /Retry/);
});

test('restaurant changes hide old data immediately and discard aborted late responses', async () => {
  const s = setup();
  s.render();
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(19));
  await flush();
  // Match the metric with its label, not digits in a live UTC timestamp.
  assert.match(text(s.render()), /Received orders 19\b/);
  assert.doesNotMatch(text(s.render('b')), /Received orders|Connected/);
  assert.equal(s.pending.length, 4);
  s.pending[2].resolve(connection(false));
  s.pending[3].resolve(today(2));
  await flush();
  const result = text(s.render('b'));
  assert.match(result, /Not connected/);
  assert.match(result, /Received orders 2\b/);
  assert.doesNotMatch(result, /Received orders 19\b/);
});

test('a previously empty result is not presented as zero while refreshing or after failure', async () => {
  const s = setup();
  s.render();
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(0));
  await flush();
  assert.match(text(s.render()), /No received orders today/);
  [...s.timers.values()][0]();
  const refreshing = text(s.render());
  assert.doesNotMatch(refreshing, /Received orders|No received orders today|Order value/);
  assert.match(refreshing, /Updating — previous data/);
  s.pending[2].resolve(connection());
  s.pending[3].reject(new Error('offline'));
  await flush();
  const failed = text(s.render());
  assert.doesNotMatch(failed, /Received orders|No received orders today|Order value/);
  assert.match(failed, /Update failed — previous data/);
  assert.match(failed, /Last successful:/);
  assert.match(failed, /Retry/);
});

test('late responses from an unmounted restaurant cannot overwrite the new one', async () => {
  const s = setup();
  s.render('a');
  s.render('b');
  assert.equal(s.pending[0].signal.aborted, true);
  assert.equal(s.pending[1].signal.aborted, true);
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(88));
  s.pending[2].resolve(connection(false));
  s.pending[3].resolve(today(2));
  await flush();
  const result = text(s.render('b'));
  assert.doesNotMatch(result, /88|Connected/);
  assert.match(result, /Not connected/);
});

test('timed-out connection is unavailable and read-only retry recovers', async () => {
  const s = setup();
  s.render();
  [...s.timers.values()][0]();
  s.pending[1].resolve(today(3));
  await flush();
  const tree = s.render();
  assert.match(text(tree), /Connection:\s+Not verified\s+·\s+Unavailable/);
  assert.match(text(tree), /3/);
  const findButton = node => {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) return node.map(findButton).find(Boolean) ?? null;
    return node.type === 'button' ? node : findButton(node.props?.children);
  };
  findButton(tree).props.onClick();
  assert.equal(s.pending.length, 4);
  s.pending[2].resolve(connection());
  s.pending[3].resolve(today(3));
  await flush();
  assert.match(text(s.render()), /Connected/);
});

test('visibility while a read is running queues exactly one follow-up', async () => {
  const s = setup();
  s.render();
  s.listeners.get('visibilitychange')();
  s.listeners.get('visibilitychange')();
  assert.equal(s.pending.length, 2);
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(5));
  await flush();
  assert.equal(s.pending.length, 4);
});

test('authorization failures clear prior source data and visibility return refreshes', async () => {
  const s = setup();
  s.render();
  s.pending[0].resolve(connection());
  s.pending[1].resolve(today(99));
  await flush();
  s.render();
  s.document.visibilityState = 'visible';
  s.listeners.get('visibilitychange')();
  s.pending[2].reject(new s.ApiError(403));
  s.pending[3].reject(new s.ApiError(403));
  await flush();
  const result = text(s.render());
  assert.doesNotMatch(result, /99|Connected|Last successful/);
  assert.match(result, /Unavailable/);
  assert.match(result, /Retry/);
});

test('UTC day rollover and denied reads never preserve old data', () => {
  const previous = Date.parse('2026-12-01T23:59:59Z');
  const next = Date.parse('2026-12-02T00:00:00Z');
  assert.equal(state.sameUtcDay(previous, next), false);
  const loaded = state.finishRead(today(4), previous);
  assert.equal(state.failRead(loaded, next, false).value.count, 4);
  assert.equal(state.failRead(loaded, next, true).value, null);
  assert.equal(state.failRead(loaded, next, true).lastSuccess, null);
});
