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

test('bounded single-flight read aborts and cannot publish its late result', async () => {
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
  assert.equal(s.updates.at(-1).reading, true);
  await s.source.refresh();
  assert.equal(calls, 1);
  resolve({ enrolled: true });
  await Promise.resolve();
  assert.equal(s.last().status, 'failure');
  assert.equal(s.updates.at(-1).reading, false);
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
