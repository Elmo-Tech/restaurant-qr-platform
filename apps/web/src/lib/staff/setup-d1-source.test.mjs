import test from 'node:test';
import assert from 'node:assert/strict';
import { createSetupSource } from './setup-d1-source.ts';

function setup(load, timeoutMs = 50) {
  const updates = [];
  const source = createSetupSource({ load, timeoutMs,
    publish: (state, reading, mutationDenied) => updates.push({ state, reading, mutationDenied }),
    isDenied: (error) => [401, 403, 404].includes(error?.status), onError: () => {},
  });
  return { source, updates, last: () => updates.at(-1).state };
}

test('initial failure, successful retry, stale refresh and denial are distinct', async () => {
  let result = new Error('offline');
  const s = setup(async () => { if (result instanceof Error) throw result; return result; });
  await s.source.refresh();
  assert.equal(s.last().status, 'failure');
  result = { enrolled: true };
  await s.source.refresh();
  const at = s.last().lastSuccess;
  result = new Error('offline');
  await s.source.refresh();
  assert.deepEqual(s.last(), { status: 'stale', data: { enrolled: true }, lastSuccess: at, error: result });
  for (const status of [401, 403, 404]) {
    result = { enrolled: true };
    await s.source.refresh();
    result = Object.assign(new Error('denied'), { status });
    await s.source.refresh();
    assert.equal(s.last().status, 'failure');
    assert.equal('data' in s.last(), false);
  }
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

test('bounded single-flight read aborts, ends its visible reading at the deadline and cannot publish its late result', async () => {
  let resolve;
  let calls = 0;
  let signal;
  const s = setup((value) => { calls++; signal = value; return new Promise((done) => { resolve = done; }); }, 10);
  const first = s.source.refresh();
  await s.source.refresh();
  assert.equal(calls, 1);
  await first;
  assert.equal(signal.aborted, true);
  assert.equal(s.last().status, 'failure');
  assert.equal(s.updates.at(-1).reading, false, 'a timed-out read is not shown as refreshing forever');
  resolve({ enrolled: true });
  await sleep(5);
  assert.equal(s.last().status, 'failure');
  assert.equal(calls, 1, 'a settle with no queued retry starts nothing');
});

test('a never-settling timed-out transport: Retry is bounded, the failure stays explicit, reads never overlap', async () => {
  let calls = 0;
  const s = setup(() => { calls++; return new Promise(() => {}); }, 20);
  await s.source.refresh();
  const failure = s.last();
  assert.equal(failure.status, 'failure');
  assert.equal(s.updates.at(-1).reading, false);
  await s.source.refresh();
  assert.equal(s.updates.at(-1).reading, true, 'Retry gives visible, bounded feedback');
  await s.source.refresh();
  assert.equal(calls, 1);
  await sleep(60);
  assert.equal(s.updates.at(-1).reading, false);
  assert.equal(s.last(), failure);
  assert.equal(calls, 1);
  await s.source.refresh();
  assert.equal(s.updates.at(-1).reading, true);
  await sleep(60);
  assert.equal(s.updates.at(-1).reading, false);
  assert.equal(calls, 1);
});

test('a never-settling refresh after a success stays stale with its last success, not refreshing', async () => {
  let calls = 0;
  const s = setup(() => (++calls === 1 ? Promise.resolve({ enrolled: true }) : new Promise(() => {})), 20);
  await s.source.refresh();
  const at = s.last().lastSuccess;
  await s.source.refresh();
  const stale = s.last();
  assert.equal(stale.status, 'stale');
  assert.deepEqual([stale.data, stale.lastSuccess], [{ enrolled: true }, at]);
  assert.equal(s.updates.at(-1).reading, false);
  await s.source.refresh();
  assert.equal(s.updates.at(-1).reading, true);
  await sleep(60);
  assert.equal(s.updates.at(-1).reading, false);
  assert.equal(s.last(), stale);
  assert.equal(calls, 2);
});

test('a Retry queued behind a stuck transport runs once when it settles inside the window; after the drop nothing starts', async () => {
  const resolvers = [];
  const s = setup(() => new Promise((done) => { resolvers.push(done); }), 40);
  await s.source.refresh();
  await s.source.refresh();
  await s.source.refresh();
  resolvers[0]({ enrolled: true });
  await sleep(5);
  assert.equal(resolvers.length, 2, 'exactly one retry ran');
  resolvers[1]({ enrolled: false });
  await sleep(5);
  assert.equal(s.last().status, 'success');
  assert.equal(s.updates.at(-1).reading, false);
  // After the window closes a late settle starts nothing, and a later explicit Retry performs a real read.
  const t = setup(() => new Promise((done) => { resolvers.push(done); }), 15);
  const before = resolvers.length;
  await t.source.refresh();
  await t.source.refresh();
  await sleep(40);
  assert.equal(t.updates.at(-1).reading, false);
  resolvers[before]({ enrolled: true });
  await sleep(5);
  assert.equal(resolvers.length, before + 1);
  const count = t.updates.length;
  await sleep(5);
  assert.equal(t.updates.length, count);
  const retry = t.source.refresh();
  assert.equal(resolvers.length, before + 2);
  resolvers[before + 1]({ enrolled: true });
  await retry;
  assert.equal(t.last().status, 'success');
});

test('mutation barrier and denied-write latch hold with a stuck transport; reads still never overlap', async () => {
  let calls = 0;
  const s = setup(() => { calls++; return new Promise(() => {}); }, 20);
  await s.source.refresh();
  assert.equal(s.last().status, 'failure');
  const token = s.source.beginMutation();
  assert.notEqual(token, null);
  assert.equal(s.source.beginMutation(), null, 'one mutation at a time');
  await s.source.refresh();
  await s.source.refresh();
  assert.equal(calls, 1, 'a read during a mutation is only queued');
  s.source.confirm({ hidden: true }, token);
  const confirmed = s.last();
  assert.deepEqual([confirmed.status, confirmed.data], ['success', { hidden: true }]);
  await sleep(10);
  // The queued read now waits behind the stuck transport, bounded, and never overwrites the confirmed result.
  await sleep(60);
  assert.equal(calls, 1);
  assert.equal(s.updates.at(-1).reading, false);
  assert.deepEqual(s.last().data, { hidden: true });
  const second = s.source.beginMutation();
  s.source.failMutation(Object.assign(new Error('denied'), { status: 403 }), second);
  assert.equal(s.updates.at(-1).mutationDenied, true);
  await s.source.refresh();
  await sleep(60);
  assert.equal(s.updates.at(-1).mutationDenied, true, 'the latch survives bounded retries');
  assert.equal(s.source.beginMutation(), null);
  assert.equal(calls, 1);
});

test('disposing clears a pending Retry timer so nothing publishes afterwards', async () => {
  const s = setup(() => new Promise(() => {}), 20);
  await s.source.refresh();
  await s.source.refresh();
  s.source.dispose();
  const count = s.updates.length;
  await sleep(60);
  assert.equal(s.updates.length, count);
});

test('scope disposal aborts and discards late responses', async () => {
  let resolve;
  let signal;
  const s = setup((value) => { signal = value; return new Promise((done) => { resolve = done; }); });
  const read = s.source.refresh();
  s.source.dispose();
  const count = s.updates.length;
  assert.equal(signal.aborted, true);
  resolve({ enrolled: true });
  await read;
  assert.equal(s.updates.length, count);
});

test('confirmed mutation supersedes an older GET; failed mutation marks previous result stale', async () => {
  let resolve;
  const s = setup(() => new Promise((done) => { resolve = done; }));
  const read = s.source.refresh();
  const firstMutation = s.source.beginMutation();
  s.source.confirm({ hidden: true }, firstMutation);
  const at = s.last().lastSuccess;
  resolve({ hidden: false });
  await read;
  assert.deepEqual(s.last(), { status: 'success', data: { hidden: true }, lastSuccess: at });
  const error = new Error('ambiguous');
  const secondMutation = s.source.beginMutation();
  s.source.failMutation(error, secondMutation);
  assert.deepEqual(s.last(), { status: 'stale', data: { hidden: true }, lastSuccess: at, error });
  const thirdMutation = s.source.beginMutation();
  s.source.failMutation({ status: 403 }, thirdMutation);
  assert.equal(s.last().status, 'failure');
});

test('focus during mutation queues one GET until the mutation settles', async () => {
  let calls = 0;
  let resolve;
  const s = setup(() => { calls++; return new Promise((done) => { resolve = done; }); });
  const initial = s.source.refresh();
  resolve({ hidden: false });
  await initial;
  const token = s.source.beginMutation();
  assert.equal(s.source.beginMutation(), null);
  await s.source.refresh();
  await s.source.refresh();
  assert.equal(calls, 1);
  s.source.confirm({ hidden: true }, token);
  await Promise.resolve();
  assert.equal(calls, 2);
  assert.equal(s.last().data.hidden, true);
  resolve({ hidden: true });
  await new Promise((done) => setImmediate(done));
  assert.equal(s.last().status, 'success');
  assert.equal(calls, 2);
});

test('mutation denial remains latched after a queued successful GET', async () => {
  let calls = 0;
  const s = setup(async () => { calls++; return { hidden: false }; });
  await s.source.refresh();
  const token = s.source.beginMutation();
  await s.source.refresh();
  assert.equal(calls, 1);
  s.source.failMutation(Object.assign(new Error('denied'), { status: 403 }), token);
  await new Promise((done) => setImmediate(done));
  assert.equal(calls, 2);
  assert.equal(s.last().status, 'success');
  assert.equal(s.updates.at(-1).mutationDenied, true);
  assert.equal(s.source.beginMutation(), null);
});

test('denied older GET invalidates an in-flight mutation result', async () => {
  let reject;
  const s = setup(() => new Promise((_, fail) => { reject = fail; }));
  const read = s.source.refresh();
  const token = s.source.beginMutation();
  reject(Object.assign(new Error('denied'), { status: 403 }));
  await read;
  assert.equal(s.last().status, 'failure');
  assert.equal(s.source.confirm({ hidden: true }, token), false);
  assert.equal(s.last().status, 'failure');
  assert.equal('data' in s.last(), false);
});
