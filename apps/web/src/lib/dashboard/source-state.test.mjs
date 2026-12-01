import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/errors.ts';
import { createSourceReader, isUncertain } from './source-state.ts';

function setup(load, timeoutMs = 100) {
  const updates = [];
  const reader = createSourceReader({ load, timeoutMs, isEmpty: (data) => data.length === 0,
    onUnauthenticated: () => false, publish: (state, busy) => updates.push({ state, busy }) });
  return { reader, updates, last: () => updates.at(-1) };
}

test('success, empty and stale retain only genuine last success; retry recovers', async () => {
  let result = [];
  const source = setup(async () => { if (result instanceof Error) throw result; return result; });
  await source.reader.refresh();
  assert.equal(source.last().state.status, 'empty');
  const at = source.last().state.lastSuccess;
  result = new Error('offline');
  await source.reader.refresh();
  assert.deepEqual(source.last().state, { status: 'stale', data: [], lastSuccess: at, error: result });
  result = ['order'];
  await source.reader.refresh();
  assert.equal(source.last().state.status, 'success');
  assert.deepEqual(source.last().state.data, ['order']);
});

test('initial error is failure; denied scope erases a previous success', async () => {
  let result = new Error('offline');
  const source = setup(async () => { if (result instanceof Error) throw result; return result; });
  await source.reader.refresh();
  assert.equal(source.last().state.status, 'failure');
  for (const status of [401, 403, 404]) {
    result = ['private'];
    await source.reader.refresh();
    result = new ApiError(status, null);
    await source.reader.refresh();
    assert.equal(source.last().state.status, 'failure');
    assert.equal('data' in source.last().state, false);
  }
});

test('single flight bounds even a noncooperative read, aborts and ignores a late success', async () => {
  let resolve;
  let calls = 0;
  let signal;
  const source = setup((s) => { calls++; signal = s; return new Promise((done) => { resolve = done; }); }, 10);
  const first = source.reader.refresh();
  await source.reader.refresh();
  assert.equal(calls, 1);
  await first;
  assert.equal(signal.aborted, true);
  assert.equal(source.last().state.status, 'failure');
  const count = source.updates.length;
  resolve(['late']);
  await Promise.resolve();
  assert.equal(source.updates.length, count);
});

test('a timed-out uncooperative read keeps the lock and queues only one retry', async () => {
  const resolvers = [];
  const source = setup(() => new Promise((resolve) => { resolvers.push(resolve); }), 10);
  await source.reader.refresh();
  assert.equal(source.last().state.status, 'failure');
  await source.reader.refresh();
  await source.reader.refresh();
  assert.equal(resolvers.length, 1);
  assert.equal(source.last().busy, true);
  resolvers[0](['late']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(resolvers.length, 2);
  assert.equal(source.last().state.status, 'failure');
  resolvers[1](['fresh']);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(source.last().state.status, 'success');
  assert.deepEqual(source.last().state.data, ['fresh']);
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a never-settling timed-out transport: queued Retry is bounded, state stays explicit, no overlap', async () => {
  let calls = 0;
  const source = setup(() => { calls++; return new Promise(() => {}); }, 20);
  await source.reader.refresh();
  assert.equal(source.last().state.status, 'failure');
  assert.equal(source.last().busy, false);
  const failure = source.last().state;

  // Retry is accepted visibly, but only as a queued retry: never a second concurrent read.
  await source.reader.refresh();
  assert.equal(source.last().busy, true);
  await source.reader.refresh();
  assert.equal(calls, 1);

  // The transport never settles: the refreshing indicator must end and the failure must remain.
  await sleep(60);
  assert.equal(source.last().busy, false);
  assert.equal(source.last().state, failure);
  assert.equal(calls, 1);

  // A later Retry gets the same bounded treatment and still never overlaps the stuck read.
  await source.reader.refresh();
  assert.equal(source.last().busy, true);
  await sleep(60);
  assert.equal(source.last().busy, false);
  assert.equal(source.last().state.status, 'failure');
  assert.equal(calls, 1);
});

test('a never-settling refresh after a success stays stale with its last success, not refreshing', async () => {
  let calls = 0;
  const source = setup(() => (++calls === 1 ? Promise.resolve(['order']) : new Promise(() => {})), 20);
  await source.reader.refresh();
  const at = source.last().state.lastSuccess;
  await source.reader.refresh();
  const stale = source.last().state;
  assert.equal(stale.status, 'stale');
  assert.equal(stale.lastSuccess, at);
  assert.deepEqual(stale.data, ['order']);
  await source.reader.refresh();
  assert.equal(source.last().busy, true);
  await sleep(60);
  assert.equal(source.last().busy, false);
  assert.equal(source.last().state, stale);
  assert.equal(calls, 2);
});

test('a dropped queued Retry does not fire when the stuck transport finally settles', async () => {
  const resolvers = [];
  const source = setup(() => new Promise((resolve) => { resolvers.push(resolve); }), 20);
  await source.reader.refresh();
  await source.reader.refresh();
  await sleep(60);
  assert.equal(source.last().busy, false);
  const count = source.updates.length;
  resolvers[0](['late']);
  await sleep(10);
  assert.equal(resolvers.length, 1);
  assert.equal(source.updates.length, count);
  assert.equal(source.last().state.status, 'failure');
  // The lock is released, so an explicit Retry now performs a real read.
  const retry = source.reader.refresh();
  assert.equal(resolvers.length, 2);
  resolvers[1](['fresh']);
  await retry;
  assert.equal(source.last().state.status, 'success');
});

test('disposing clears a queued Retry timer so nothing publishes afterwards', async () => {
  const source = setup(() => new Promise(() => {}), 20);
  await source.reader.refresh();
  await source.reader.refresh();
  source.reader.dispose();
  const count = source.updates.length;
  await sleep(60);
  assert.equal(source.updates.length, count);
});

test('an empty success is uncertain until a deferred refresh settles', async () => {
  let resolve;
  let calls = 0;
  const source = setup(() => ++calls === 1 ? Promise.resolve([]) : new Promise((done) => { resolve = done; }));
  await source.reader.refresh();
  assert.equal(isUncertain(source.last().state, source.last().busy), false);
  const pending = source.reader.refresh();
  assert.equal(source.last().state.status, 'empty');
  assert.equal(isUncertain(source.last().state, source.last().busy), true);
  resolve([]);
  await pending;
  assert.equal(isUncertain(source.last().state, source.last().busy), false);
});

test('one source failure does not prevent another source from succeeding', async () => {
  const failed = setup(async () => { throw new Error('offline'); });
  const ready = setup(async () => ['ready']);
  await Promise.all([failed.reader.refresh(), ready.reader.refresh()]);
  assert.equal(failed.last().state.status, 'failure');
  assert.equal(ready.last().state.status, 'success');
  assert.deepEqual(ready.last().state.data, ['ready']);
});

test('disposing aborts and discards a late scope response', async () => {
  let resolve;
  let signal;
  const source = setup((s) => { signal = s; return new Promise((done) => { resolve = done; }); });
  const read = source.reader.refresh();
  source.reader.dispose();
  const count = source.updates.length;
  assert.equal(signal.aborted, true);
  resolve(['old scope']);
  await read;
  assert.equal(source.updates.length, count);
});
