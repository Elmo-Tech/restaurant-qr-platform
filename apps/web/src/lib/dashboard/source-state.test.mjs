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
