import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function setup() {
  const calls = [];
  const apiFetch = (path, { signal }) => new Promise((resolve, reject) => {
    calls.push({ path, signal, resolve, reject });
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const path = resolve(dirname(fileURLToPath(import.meta.url)), 'd1-get-connection.ts');
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const getConnection = (id, options) => apiFetch(`/restaurants/${id}/whatsapp-tracking/connection`, options).then(response => response.data);
  vm.runInNewContext(code, { exports, require: () => ({ getConnection }), AbortController, DOMException, Map, Promise });
  return { calls, get: exports.getDashboardConnection, invalidate: exports.invalidateDashboardConnection, subscribe: exports.subscribeDashboardConnection, subscribeResults: exports.subscribeDashboardConnectionResults, subscribeFailures: exports.subscribeDashboardConnectionFailures, begin: exports.beginDashboardConnectionMutation, end: exports.endDashboardConnectionMutation };
}

test('one shared read per restaurant, isolated waiter cancellation, no caching', async () => {
  const { calls, get } = setup();
  const a = new AbortController(), b = new AbortController(), c = new AbortController();
  const first = get('r1', a.signal), second = get('r1', b.signal), other = get('r2', c.signal);
  assert.equal(calls.length, 2);
  a.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(calls[0].signal.aborted, false);
  calls[0].resolve({ data: { state: 'CONNECTED' } });
  calls[1].resolve({ data: { state: 'NOT_CONNECTED' } });
  assert.equal((await second).state, 'CONNECTED');
  assert.equal((await other).state, 'NOT_CONNECTED');
  const next = get('r1', new AbortController().signal);
  assert.equal(calls.length, 3);
  calls[2].resolve({ data: { state: 'NOT_CONNECTED' } });
  assert.equal((await next).state, 'NOT_CONNECTED');
});

test('pairing invalidates the old read and notifies only subscribed restaurant listeners', async () => {
  const { calls, get, invalidate, subscribe } = setup();
  let notices = 0, otherNotices = 0;
  const unsubscribe = subscribe('r', () => notices++);
  subscribe('other', () => otherNotices++);
  const old = get('r', new AbortController().signal);
  invalidate('r');
  await assert.rejects(old);
  assert.equal(calls[0].signal.aborted, true);
  assert.equal(notices, 1);
  assert.equal(otherNotices, 0);
  const fresh = get('r', new AbortController().signal);
  assert.equal(calls.length, 2);
  calls[1].resolve({ data: { state: 'CONNECTED' } });
  assert.equal((await fresh).state, 'CONNECTED');
  unsubscribe();
  invalidate('r');
  assert.equal(notices, 1);
});

test('pairing barrier aborts old reads and waits for every mutation before starting new reads', async () => {
  const { calls, get, begin, end, subscribe } = setup();
  const notices = [];
  subscribe('r', pending => notices.push(pending));
  const old = get('r', new AbortController().signal);
  begin('r');
  begin('r');
  await assert.rejects(old);
  const waiting = get('r', new AbortController().signal);
  const other = get('other', new AbortController().signal);
  assert.equal(calls.length, 2);
  calls[1].resolve({ data: { state: 'CONNECTED' } });
  await other;
  end('r');
  assert.equal(calls.length, 2);
  end('r');
  assert.equal(calls.length, 3);
  calls[2].resolve({ data: { state: 'CONNECTED' } });
  assert.equal((await waiting).state, 'CONNECTED');
  assert.deepEqual(notices, [true, true, true, false]);
});

test('last waiter abort cancels transport and a subsequent read starts afresh', async () => {
  const { calls, get } = setup();
  const a = new AbortController(), b = new AbortController();
  const first = get('r', a.signal), second = get('r', b.signal);
  a.abort();
  b.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(second, { name: 'AbortError' });
  assert.equal(calls[0].signal.aborted, true);
  const fresh = get('r', new AbortController().signal);
  assert.equal(calls.length, 2);
  calls[1].resolve({ data: { state: 'CONNECTED' } });
  assert.equal((await fresh).state, 'CONNECTED');
});

test('a completed read is announced once to every subscribed consumer of that restaurant, however many waited', async () => {
  const { calls, get, subscribeResults } = setup();
  const seen = [], other = [];
  subscribeResults('r', connection => seen.push(connection.state));
  subscribeResults('r', connection => seen.push(`second:${connection.state}`));
  subscribeResults('other', connection => other.push(connection.state));
  const first = get('r', new AbortController().signal), second = get('r', new AbortController().signal);
  assert.equal(calls.length, 1);
  calls[0].resolve({ data: { state: 'CONNECTED' } });
  await Promise.all([first, second]);
  assert.deepEqual(seen, ['CONNECTED', 'second:CONNECTED']);
  assert.deepEqual(other, []);
});

test('a read superseded by invalidation or a pairing write is never announced, and unsubscribing stops delivery', async () => {
  const { calls, get, invalidate, subscribeResults } = setup();
  const seen = [];
  const unsubscribe = subscribeResults('r', connection => seen.push(connection.state));
  const old = get('r', new AbortController().signal);
  invalidate('r');
  await assert.rejects(old);
  const fresh = get('r', new AbortController().signal);
  calls[1].resolve({ data: { state: 'NOT_CONNECTED' } });
  await fresh;
  assert.deepEqual(seen, ['NOT_CONNECTED']);
  unsubscribe();
  const later = get('r', new AbortController().signal);
  calls[2].resolve({ data: { state: 'CONNECTED' } });
  await later;
  assert.deepEqual(seen, ['NOT_CONNECTED']);
});

test('a consumer that throws does not stop the others from receiving the result', async () => {
  const { calls, get, subscribeResults } = setup();
  const seen = [];
  subscribeResults('r', () => { throw new Error('boom'); });
  subscribeResults('r', connection => seen.push(connection.state));
  const read = get('r', new AbortController().signal);
  calls[0].resolve({ data: { state: 'CONNECTED' } });
  assert.equal((await read).state, 'CONNECTED');
  assert.deepEqual(seen, ['CONNECTED']);
});

test('a failed or refused read is announced once to every consumer of that restaurant, however many waited', async () => {
  const { calls, get, subscribeFailures, subscribeResults } = setup();
  const failures = [], other = [], results = [];
  subscribeFailures('r', error => failures.push(`a:${error.status}`));
  subscribeFailures('r', error => failures.push(`b:${error.status}`));
  subscribeFailures('other', error => other.push(error.status));
  subscribeResults('r', connection => results.push(connection.state));
  const first = get('r', new AbortController().signal), second = get('r', new AbortController().signal);
  assert.equal(calls.length, 1);
  calls[0].reject(Object.assign(new Error('forbidden'), { status: 403 }));
  await assert.rejects(first);
  await assert.rejects(second);
  assert.deepEqual(failures, ['a:403', 'b:403']);
  assert.deepEqual(other, []);
  assert.deepEqual(results, []);
});

test('an aborted, superseded or unsubscribed read is never announced as a failure', async () => {
  const { calls, get, invalidate, subscribeFailures } = setup();
  const seen = [];
  const unsubscribe = subscribeFailures('r', error => seen.push(error.message));
  const controller = new AbortController();
  const lone = get('r', controller.signal);
  controller.abort(); // the only waiter leaves: the request is cancelled, not failed
  await assert.rejects(lone, { name: 'AbortError' });
  const superseded = get('r', new AbortController().signal);
  invalidate('r'); // a pairing write: the old read is no longer about the current state
  await assert.rejects(superseded);
  assert.deepEqual(seen, []);
  const failing = get('r', new AbortController().signal);
  calls[2].reject(Object.assign(new Error('unavailable'), { status: 503 }));
  await assert.rejects(failing);
  assert.deepEqual(seen, ['unavailable']);
  unsubscribe();
  const later = get('r', new AbortController().signal);
  calls[3].reject(Object.assign(new Error('again'), { status: 503 }));
  await assert.rejects(later);
  assert.deepEqual(seen, ['unavailable']);
});
