import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const path = resolve(here, '../../app/staff/restaurants/[restaurantId]/settings/ordering/WhatsappConnectionCard.tsx');
const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const modelCode = ts.transpileModule(readFileSync(resolve(here, '../whatsapp-management/model.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const model = {};
vm.runInNewContext(modelCode, { exports: model, require: () => ({}) });
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const text = node => node == null || typeof node === 'boolean' ? '' : typeof node !== 'object' ? String(node) : Array.isArray(node) ? node.map(text).join(' ') : text(node.props?.children);
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) return node.map(child => find(child, predicate)).find(Boolean) ?? null;
  return predicate(node) ? node : find(node.props?.children, predicate);
};
const connection = (connected = false) => ({ connected, state: connected ? 'CONNECTED' : 'NOT_CONNECTED', number: connected ? '123' : null, qrCode: null, qrText: null, pairingCodeEnabled: true });

function setup() {
  const slots = [], effects = [], requests = [], mutations = [], timers = new Map(), listeners = new Map();
  let index = 0, timerId = 0, resultListener, failureListener;
  const same = (a, b) => a && a.length === b.length && b.every((value, i) => value === a[i]);
  const react = {
    useState(initial) { const n = index++; if (!(n in slots)) slots[n] = typeof initial === 'function' ? initial() : initial; return [slots[n], value => { slots[n] = typeof value === 'function' ? value(slots[n]) : value; }]; },
    useRef(initial) { const n = index++; return slots[n] ??= { current: initial }; },
    useCallback(fn, deps) { const n = index++; if (!slots[n] || !same(slots[n].deps, deps)) slots[n] = { deps, fn }; return slots[n].fn; },
    useEffect(fn, deps) { const n = index++; if (!slots[n] || !same(slots[n].deps, deps)) effects.push(() => { slots[n]?.cleanup?.(); slots[n] = { deps, cleanup: fn() }; }); },
  };
  const document = { visibilityState: 'visible', addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name) };
  const window = { setTimeout: fn => { const id = ++timerId; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id), setInterval: fn => { const id = ++timerId; timers.set(id, fn); return id; }, clearInterval: id => timers.delete(id) };
  class ApiError extends Error { constructor(status) { super('denied'); this.status = status; } }
  const getDashboardConnection = (id, signal) => new Promise((resolve, reject) => {
    requests.push({ id, signal, resolve, reject });
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const mutation = id => new Promise((resolve, reject) => mutations.push({ id, resolve, reject }));
  const jsx = (type, props) => ({ type, props });
  const imports = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'next/link': { default: 'Link' }, qrcode: { default: { toDataURL: async () => 'qr-image' } },
    '../../../../../../components/ui/Button': { Button: 'Button' },
    '../../../../../../components/staff/icons': { IconQr: 'IconQr', IconPhonePreview: 'IconPhonePreview' },
    '../../../../../../lib/whatsapp-tracking/api': { connectWhatsapp: mutation, connectWhatsappByCode: mutation },
    '../../../../../../lib/whatsapp-tracking/d1-get-connection': { getDashboardConnection, beginDashboardConnectionMutation() {}, endDashboardConnectionMutation() {}, subscribeDashboardConnectionResults: (_id, listener) => { resultListener = listener; return () => { resultListener = undefined; }; }, subscribeDashboardConnectionFailures: (_id, listener) => { failureListener = listener; return () => { failureListener = undefined; }; } },
    '../../../../../../lib/i18n/client': { useStaffI18n: () => ({ locale: 'en' }) },
    '../../../../../../lib/api/errors': { ApiError },
    '../../../../../../lib/whatsapp-management/model': model,
  };
  const exports = {};
  vm.runInNewContext(code, { exports, require: key => { assert.ok(key in imports, key); return imports[key]; }, window, document, Date, Error, AbortController, queueMicrotask });
  const render = (restaurantId = 'a', extra = {}) => { index = 0; const tree = exports.WhatsappConnectionCard({ restaurantId, canManage: true, hasWhatsappNumber: true, orderingEnabled: true, ...extra }); while (effects.length) effects.shift()(); return tree; };
  const button = (tree, label) => find(tree, node => (node.type === 'Button' || node.type === 'button') && text(node).includes(label));
  return { render, button, requests, mutations, timers, listeners, ApiError, announce: value => resultListener?.(value), announceFailure: error => failureListener?.(error) };
}

for (const status of [401, 403, 404]) {
  test(`status ${status} removes previous connection and transient pairing credentials`, async () => {
    const s = setup(); s.render(); await flush();
    s.requests[0].resolve(connection()); await flush();
    s.button(s.render(), 'Generate pairing QR').props.onClick();
    s.mutations[0].resolve({ ...connection(), qrCode: 'secret-qr' }); await flush();
    let tree = s.render();
    assert.ok(find(tree, node => node.type === 'img' && node.props.src === 'secret-qr'));
    s.requests[1].reject(new s.ApiError(status)); await flush();
    tree = s.render();
    assert.match(text(tree), /Connection status unknown/);
    assert.doesNotMatch(text(tree), /Last successful check/);
    assert.equal(find(tree, node => node.type === 'img' && node.props.src === 'secret-qr'), null);
    assert.equal(s.button(tree, 'Generate pairing QR').props.disabled, true);
    assert.equal(s.button(tree, 'Link with phone code').props.disabled, true);
    s.button(tree, 'Refresh status').props.onClick();
    s.requests[2].resolve(connection(true)); await flush();
    assert.match(text(s.render()), /Connected · number verified/);
  });
}

test('network failure keeps transient QR but disables stale pairing controls until recovery', async () => {
  const s = setup(); s.render(); await flush();
  s.requests[0].resolve(connection()); await flush();
  s.button(s.render(), 'Generate pairing QR').props.onClick();
  s.mutations[0].resolve({ ...connection(), qrCode: 'secret-qr' }); await flush();
  s.requests[1].reject(new Error('offline')); await flush();
  let tree = s.render();
  assert.match(text(tree), /Connection status unknown/);
  assert.match(text(tree), /Last successful check/);
  assert.ok(find(tree, node => node.type === 'img' && node.props.src === 'secret-qr'));
  assert.equal(s.button(tree, 'Generate new QR').props.disabled, true);
  assert.equal(s.button(tree, 'Link with phone code').props.disabled, true);
  s.button(tree, 'Refresh status').props.onClick();
  s.requests[2].resolve(connection()); await flush();
  tree = s.render();
  assert.ok(find(tree, node => node.type === 'img' && node.props.src === 'secret-qr'));
  assert.equal(s.button(tree, 'Generate new QR').props.disabled, false);
});

test('replacement clears old QR immediately, does not poll during POST, and reports a lost response without replay', async () => {
  const s = setup(); s.render(); await flush();
  s.requests[0].resolve(connection()); await flush();
  s.button(s.render(), 'Generate pairing QR').props.onClick();
  s.mutations[0].resolve({ ...connection(), qrCode: 'old-secret-qr' }); await flush();
  s.requests[1].resolve(connection()); await flush();
  let tree = s.render();
  assert.ok(find(tree, node => node.type === 'img' && node.props.src === 'old-secret-qr'));
  s.button(tree, 'Generate new QR').props.onClick();
  tree = s.render();
  assert.equal(find(tree, node => node.type === 'img' && node.props.src === 'old-secret-qr'), null);
  assert.match(text(tree), /Pairing in progress · connection unknown/);
  s.listeners.get('visibilitychange')();
  assert.equal(s.requests.length, 2);
  assert.equal(s.mutations.length, 2);
  s.mutations[1].reject(new Error('response lost')); await flush();
  assert.equal(s.requests.length, 3);
  s.requests[2].resolve(connection()); await flush();
  tree = s.render();
  assert.match(text(tree), /pairing request result is unknown/i);
  assert.equal(find(tree, node => node.type === 'img' && node.props.src === 'old-secret-qr'), null);
  assert.equal(s.button(tree, 'Generate pairing QR').props.disabled, false);
  assert.equal(s.mutations.length, 2);
});

test('POST authorization denial remains latched after a successful status read', async () => {
  const s = setup(); s.render(); await flush();
  s.requests[0].resolve(connection()); await flush();
  s.button(s.render(), 'Generate pairing QR').props.onClick();
  s.mutations[0].reject(new s.ApiError(403)); await flush();
  s.requests[1].resolve(connection()); await flush();
  const tree = s.render();
  assert.match(text(tree), /Pairing permission was denied/);
  assert.equal(s.button(tree, 'Generate pairing QR').props.disabled, true);
  assert.equal(s.button(tree, 'Link with phone code').props.disabled, true);
  assert.equal(s.mutations.length, 1);
});

test('a connected device whose number is not the expected primary number is not "number verified"', async () => {
  const s = setup();
  s.render('a', { expectedNumber: '+20 111 222 3344' }); await flush();
  s.requests[0].resolve(connection(true)); // the Backend names the device number '123'
  await flush();
  const mismatched = text(s.render('a', { expectedNumber: '+20 111 222 3344' }));
  assert.match(mismatched, /different number/);
  assert.doesNotMatch(mismatched, /number verified/);
});

test('without an expected number the card keeps the Backend\'s own connected answer', async () => {
  const s = setup();
  s.render('a'); await flush();
  s.requests[0].resolve(connection(true));
  await flush();
  assert.match(text(s.render('a')), /Connected · number verified/);
  assert.match(text(s.render('a', { expectedNumber: '123' })), /Connected · number verified/);
});

test('a read another consumer completed updates the card', async () => {
  const s = setup();
  s.render('a'); await flush();
  s.requests[0].resolve(connection(true)); await flush();
  assert.match(text(s.render('a')), /Connected · number verified/);
  s.announce(connection(false)); // e.g. the management screen's poll found the device unlinked
  assert.match(text(s.render('a')), /Not connected/);
});

test('a failed read another consumer completed invalidates the card\'s old verified state at once', async () => {
  const s = setup();
  s.render('a'); await flush();
  s.requests[0].resolve(connection(true)); await flush();
  assert.match(text(s.render('a')), /Connected · number verified/);
  s.announceFailure(new s.ApiError(503, 'WHATSAPP_PROVIDER_UNAVAILABLE', 'down')); // the management screen's read failed
  const after = text(s.render('a'));
  assert.doesNotMatch(after, /number verified/);
  assert.doesNotMatch(after, /Connected/);
});

test('a refused read another consumer completed removes what the card knew', async () => {
  const s = setup();
  s.render('a'); await flush();
  s.requests[0].resolve(connection(true)); await flush();
  assert.match(text(s.render('a')), /Connected · number verified/);
  s.announceFailure(new s.ApiError(403, 'PERMISSION_DENIED', 'no')); // authority revoked
  assert.doesNotMatch(text(s.render('a')), /number verified|Connected/);
});
