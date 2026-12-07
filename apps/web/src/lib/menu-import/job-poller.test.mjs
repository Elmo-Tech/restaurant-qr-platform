import test from 'node:test';
import assert from 'node:assert/strict';
import { pollDelay, startJobPoller, POLL_BASE_MS, POLL_MAX_DELAY_MS } from './job-poller.ts';

/** A fake clock: `advance(ms)` runs due timers in order and lets their promises settle. */
function fakeClock() {
  let time = 0;
  let nextId = 1;
  const pending = new Map();
  return {
    now: () => time,
    timers: {
      setTimeout: (run, ms) => { const id = nextId++; pending.set(id, { at: time + ms, run }); return id; },
      clearTimeout: (id) => { pending.delete(id); },
    },
    pendingCount: () => pending.size,
    async advance(ms) {
      const target = time + ms;
      for (;;) {
        const due = [...pending.entries()].filter(([, entry]) => entry.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        pending.delete(due[0]);
        time = due[1].at;
        due[1].run();
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      }
      time = target;
    },
  };
}

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

test('the delay doubles with each failure in a row and is capped', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((n) => pollDelay(n)), [3000, 6000, 12000, 24000, 30000, 30000, 30000]);
  assert.equal(pollDelay(0), POLL_BASE_MS);
  assert.equal(pollDelay(50), POLL_MAX_DELAY_MS);
});

test('reads never overlap: the next one is scheduled only after the previous one settled', async () => {
  const clock = fakeClock();
  const reads = [];
  const poller = startJobPoller({
    read: () => { const d = deferred(); reads.push(d); return d.promise; },
    isSettled: (job) => job !== 'PROCESSING', onSettled: () => {}, onPause: () => {},
    timers: clock.timers, now: clock.now,
  });
  await clock.advance(3000);
  assert.equal(reads.length, 1);
  await clock.advance(60_000); // a very slow answer: no second read is started meanwhile
  assert.equal(reads.length, 1);
  assert.equal(clock.pendingCount(), 1, 'only the overall deadline is pending while a read is in flight');
  reads[0].resolve('PROCESSING');
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.equal(clock.pendingCount(), 2, 'the next read (and the overall deadline) are pending after the answer');
  await clock.advance(3000);
  assert.equal(reads.length, 2);
  poller.stop();
});

test('a settled job stops the loop and is reported once', async () => {
  const clock = fakeClock();
  const settled = [];
  let calls = 0;
  startJobPoller({
    read: async () => (++calls < 3 ? 'PROCESSING' : 'READY_FOR_REVIEW'),
    isSettled: (job) => job !== 'PROCESSING', onSettled: (job) => settled.push(job), onPause: () => assert.fail('no pause'),
    timers: clock.timers, now: clock.now,
  });
  await clock.advance(3000 * 3);
  assert.deepEqual(settled, ['READY_FOR_REVIEW']);
  assert.equal(clock.pendingCount(), 0);
  await clock.advance(120_000);
  assert.equal(calls, 3);
});

test('failures back off and, after the cap, the loop pauses and asks for explicit recovery', async () => {
  const clock = fakeClock();
  const times = [];
  const pauses = [];
  startJobPoller({
    read: async () => { times.push(clock.now()); throw new Error('network'); },
    isSettled: () => false, onSettled: () => {}, onPause: (reason) => pauses.push(reason),
    timers: clock.timers, now: clock.now, maxFailures: 5,
  });
  await clock.advance(10 * 60_000);
  // 3 s, then +6 s, +12 s, +24 s, +30 s (the cap): five failures in a row, then the pause.
  assert.deepEqual(times, [3000, 9000, 21000, 45000, 75000]);
  assert.deepEqual(pauses, ['failures']);
  assert.equal(clock.pendingCount(), 0, 'nothing is scheduled after the pause');
});

test('one success resets the failure count', async () => {
  const clock = fakeClock();
  const outcomes = ['fail', 'fail', 'ok', 'fail', 'fail', 'ok'];
  let n = 0;
  const pauses = [];
  startJobPoller({
    read: async () => { const next = outcomes[n++ % outcomes.length]; if (next === 'fail') throw new Error('x'); return 'PROCESSING'; },
    isSettled: () => false, onSettled: () => {}, onPause: (reason) => pauses.push(reason),
    timers: clock.timers, now: clock.now, maxFailures: 3,
  });
  await clock.advance(5 * 60_000);
  assert.deepEqual(pauses, [], 'two failures, a success, two failures: never three in a row');
});

test('a definite refusal pauses at once instead of repeating a request that cannot succeed', async () => {
  const clock = fakeClock();
  const pauses = [];
  let calls = 0;
  startJobPoller({
    read: async () => { calls += 1; throw Object.assign(new Error('gone'), { status: 404 }); },
    isSettled: () => false, onSettled: () => {}, onPause: (reason, caught) => pauses.push([reason, caught.status]),
    isFatal: (caught) => caught.status === 404, timers: clock.timers, now: clock.now,
  });
  await clock.advance(60_000);
  assert.equal(calls, 1);
  assert.deepEqual(pauses, [['fatal', 404]]);
});

test('following is bounded in time: a job that never settles pauses with "timeout"', async () => {
  const clock = fakeClock();
  const pauses = [];
  let calls = 0;
  startJobPoller({
    read: async () => { calls += 1; return 'PROCESSING'; },
    isSettled: () => false, onSettled: () => {}, onPause: (reason) => pauses.push(reason),
    timers: clock.timers, now: clock.now, maxDurationMs: 60_000,
  });
  await clock.advance(10 * 60_000);
  assert.deepEqual(pauses, ['timeout']);
  assert.ok(calls > 0 && calls <= 20, `bounded number of reads (${calls})`);
  assert.equal(clock.pendingCount(), 0);
});

test('stop() cancels the timer and aborts the read in flight; a late answer is dropped', async () => {
  const clock = fakeClock();
  const settled = [];
  const reads = [];
  let signal = null;
  const poller = startJobPoller({
    read: (s) => { signal = s; const d = deferred(); reads.push(d); return d.promise; },
    isSettled: () => true, onSettled: (job) => settled.push(job), onPause: () => assert.fail('no pause'),
    timers: clock.timers, now: clock.now,
  });
  await clock.advance(3000);
  assert.equal(signal.aborted, false);
  poller.stop();
  assert.equal(signal.aborted, true);
  reads[0].resolve('READY_FOR_REVIEW');
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.deepEqual(settled, [], 'the late answer of a left page is ignored');

  const second = startJobPoller({ read: async () => 'x', isSettled: () => true, onSettled: () => assert.fail('stopped'), onPause: () => {}, timers: clock.timers, now: clock.now });
  assert.equal(clock.pendingCount(), 2, 'the first read and the overall deadline');
  second.stop();
  assert.equal(clock.pendingCount(), 0, 'stopping before the first read clears both timers');
});

test('an explicit check reads at once', async () => {
  const clock = fakeClock();
  const settled = [];
  startJobPoller({ read: async () => 'READY', isSettled: () => true, onSettled: (job) => settled.push(job), onPause: () => {}, immediate: true, timers: clock.timers, now: clock.now });
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
  assert.deepEqual(settled, ['READY']);
});

const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

test('the deadline holds when a request never settles: it is aborted, the pause is reported once, no timer is left', async () => {
  const clock = fakeClock();
  const pauses = [];
  const settled = [];
  const signals = [];
  const reads = [];
  startJobPoller({
    read: (signal) => { signals.push(signal); const d = deferred(); reads.push(d); return d.promise; },
    isSettled: () => true, onSettled: (job) => settled.push(job), onPause: (reason, caught) => pauses.push([reason, caught]),
    timers: clock.timers, now: clock.now, maxDurationMs: 60_000,
  });
  await clock.advance(3000);
  assert.equal(reads.length, 1);
  assert.equal(signals[0].aborted, false);
  await clock.advance(56_999); // 59.999 s: still waiting
  assert.deepEqual(pauses, []);
  await clock.advance(1);
  assert.deepEqual(pauses, [['timeout', null]]);
  assert.equal(signals[0].aborted, true, 'the outstanding read is aborted at the deadline');
  assert.equal(clock.pendingCount(), 0, 'no timer survives the deadline');

  // The request finally answers -- success or failure: both are ignored.
  reads[0].resolve('READY_FOR_REVIEW');
  await settle();
  await clock.advance(10 * 60_000);
  assert.deepEqual(settled, []);
  assert.equal(pauses.length, 1);
  assert.equal(reads.length, 1, 'no further read is started');
});

test('a late failure after the deadline neither pauses again nor schedules anything', async () => {
  const clock = fakeClock();
  const pauses = [];
  const reads = [];
  startJobPoller({
    read: () => { const d = deferred(); reads.push(d); return d.promise; },
    isSettled: () => false, onSettled: () => assert.fail('stopped'), onPause: (reason) => pauses.push(reason),
    timers: clock.timers, now: clock.now, maxDurationMs: 30_000, maxFailures: 1,
  });
  await clock.advance(30_000);
  assert.deepEqual(pauses, ['timeout']);
  reads[0].reject(new Error('socket closed'));
  await settle();
  assert.deepEqual(pauses, ['timeout'], 'not reported a second time as a failure');
  assert.equal(clock.pendingCount(), 0);
});

test('the deadline also cuts a back-off wait, and a read that never settles after a failure', async () => {
  const clock = fakeClock();
  const pauses = [];
  let calls = 0;
  const reads = [];
  startJobPoller({
    read: () => { calls += 1; if (calls === 1) return Promise.reject(new Error('network')); const d = deferred(); reads.push(d); return d.promise; },
    isSettled: () => false, onSettled: () => {}, onPause: (reason) => pauses.push(reason),
    timers: clock.timers, now: clock.now, maxDurationMs: 20_000,
  });
  await clock.advance(3000 + 6000); // first read fails, the second one (after 6 s) hangs
  assert.equal(calls, 2);
  await clock.advance(20_000);
  assert.deepEqual(pauses, ['timeout']);
  assert.equal(clock.pendingCount(), 0);
});

test('stop() (navigation) clears the deadline: it never fires afterwards, and a late answer is dropped', async () => {
  const clock = fakeClock();
  const reads = [];
  const poller = startJobPoller({
    read: () => { const d = deferred(); reads.push(d); return d.promise; },
    isSettled: () => true, onSettled: () => assert.fail('left the page'), onPause: () => assert.fail('left the page'),
    timers: clock.timers, now: clock.now, maxDurationMs: 60_000,
  });
  await clock.advance(3000);
  poller.stop();
  assert.equal(clock.pendingCount(), 0);
  await clock.advance(10 * 60_000);
  reads[0].resolve('READY_FOR_REVIEW');
  await settle();
});

test('a restart (Check again) starts a fresh deadline; the answer of the replaced run is ignored', async () => {
  const clock = fakeClock();
  const settled = [];
  const pauses = [];
  const first = [];
  const second = [];
  const common = { isSettled: () => true, timers: clock.timers, now: clock.now, maxDurationMs: 60_000 };
  const run1 = startJobPoller({
    ...common, read: () => { const d = deferred(); first.push(d); return d.promise; },
    onSettled: (job) => settled.push(['first', job]), onPause: (reason) => pauses.push(['first', reason]),
  });
  await clock.advance(3000);
  run1.stop(); // what the effect cleanup does before the restart
  const run2 = startJobPoller({
    ...common, immediate: true, read: () => { const d = deferred(); second.push(d); return d.promise; },
    onSettled: (job) => settled.push(['second', job]), onPause: (reason) => pauses.push(['second', reason]),
  });
  await settle();
  first[0].resolve('STALE_ANSWER');
  await settle();
  assert.deepEqual(settled, [], 'the replaced run cannot report');
  await clock.advance(59_999);
  assert.deepEqual(pauses, [], 'the new run has its own full deadline');
  await clock.advance(1);
  assert.deepEqual(pauses, [['second', 'timeout']]);
  second[0].resolve('LATE');
  await settle();
  assert.deepEqual(settled, []);
  run2.stop();
  assert.equal(clock.pendingCount(), 0);
});
