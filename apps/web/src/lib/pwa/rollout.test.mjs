import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { parseRollout, staffPwaAllowed, guestPwaAllowed, staffRolloutAvailable } from './rollout.ts';
import { RETIRE_WORKER } from './retire-worker.ts';
const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const member = (id, status = 'ACTIVE', demoExpiresAt = null) => ({ restaurant: { id, status, demoExpiresAt } });
test('missing, malformed and off settings never enroll any restaurant', () => {
  for (const mode of [undefined, '', 'off', 'typo', 'ALL']) {
    const config = parseRollout(mode, id, 'pizza-one');
    assert.equal(staffRolloutAvailable(config), false);
    assert.equal(staffPwaAllowed([member(id)], config), false);
    assert.equal(guestPwaAllowed('pizza-one', config), false);
  }
});
test('pilot exact restaurant ID and guest slug, no mixed/demo/inactive membership', () => {
  const config = parseRollout('pilot', id, 'pizza-one');
  assert.equal(staffPwaAllowed([member(id)], config), true);
  for (const members of [[], [member(other)], [member(id), member(other)], [member(id, 'SUSPENDED')], [member(id, 'ACTIVE', 'demo')]]) assert.equal(staffPwaAllowed(members, config), false);
  assert.equal(guestPwaAllowed('pizza-one', config), true);
  for (const slug of ['pizza-two', 'pizza-one-extra', null, 'staff']) assert.equal(guestPwaAllowed(slug, config), false);
  assert.equal(staffRolloutAvailable(parseRollout('pilot', id + ',*', 'pizza-one')), false);
  assert.equal(guestPwaAllowed('pizza-one', parseRollout('pilot', id, 'pizza-one,*')), false);
});
test('explicit all mode remains restricted to active non-demo staff and valid guest slugs', () => {
  const config = parseRollout('all', '', '');
  assert.equal(staffPwaAllowed([member(id), member(other)], config), true);
  assert.equal(staffPwaAllowed([member(id, 'ACTIVE', 'demo')], config), false);
  assert.equal(guestPwaAllowed('pizza-two', config), true);
  assert.equal(guestPwaAllowed('staff', config), false);
});
test('retirement script activates and unregisters, with no fetch or push handler', async () => {
  const handlers = new Map(); let activated = 0; let removed = 0;
  vm.runInNewContext(RETIRE_WORKER, { self: { addEventListener: (name, fn) => handlers.set(name, fn), skipWaiting: async () => { activated++; }, registration: { unregister: async () => { removed++; } } } });
  for (const name of ['install', 'activate']) { let pending; handlers.get(name)({ waitUntil: p => { pending = p; } }); await pending; }
  assert.deepEqual([...handlers.keys()], ['install', 'activate']);
  assert.equal(activated, 1); assert.equal(removed, 1);
});
