import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveBranchRows,
  derivePrimaryStatus,
  destinationChanges,
  digitsOf,
  inheritingCount,
  nextEffectiveNumber,
  routingOnlyCount,
} from './model.ts';

const PRIMARY = '+201005550100';
const connection = (over = {}) => ({ connected: false, state: 'NOT_CONNECTED', number: null, qrCode: null, qrText: null, ...over });
const status = (over = {}) => derivePrimaryStatus({
  entitled: true, primaryNumber: PRIMARY, orderingEnabled: true, canReadConnection: true,
  read: { state: 'ok', connection: connection() }, ...over,
});
const branch = (id, over = {}) => ({
  id, name: id, translations: [], status: 'ACTIVE', timezone: 'Africa/Cairo', phone: null, address: null,
  whatsappNumber: null,
  whatsappRouting: { override: null, restaurantNumber: PRIMARY, effectiveNumber: PRIMARY, source: 'RESTAURANT', matchesRestaurantNumber: true, tracking: 'RESTAURANT_CONNECTION' },
  ...over,
});
const custom = (id, number, same = false) => branch(id, {
  whatsappNumber: number,
  whatsappRouting: { override: number, restaurantNumber: PRIMARY, effectiveNumber: number, source: 'BRANCH', matchesRestaurantNumber: same, tracking: same ? 'RESTAURANT_CONNECTION' : 'NOT_CONNECTED' },
});

test('the primary status is the connection\'s own answer, in a fixed order of prerequisites', () => {
  assert.equal(status({ entitled: false }), 'NOT_ENTITLED');
  assert.equal(status({ primaryNumber: null }), 'NO_NUMBER');
  assert.equal(status({ orderingEnabled: false }), 'ORDERING_OFF');
  assert.equal(status({ canReadConnection: false }), 'NOT_VISIBLE');
  assert.equal(status({ read: { state: 'loading' } }), 'LOADING');
  assert.equal(status({ read: { state: 'ok', connection: connection({ connected: true, state: 'CONNECTED', number: '201005550100' }) } }), 'VERIFIED');
  assert.equal(status(), 'NOT_LINKED');
  assert.equal(status({ read: { state: 'ok', connection: connection({ state: 'NOT_CONFIGURED' }) } }), 'NOT_CONFIGURED');
});

test('a failed or unavailable read is never shown as "not linked"', () => {
  assert.equal(status({ read: { state: 'failed' } }), 'UNAVAILABLE');
  assert.equal(status({ read: { state: 'ok', connection: connection({ state: 'UNAVAILABLE' }) } }), 'UNAVAILABLE');
});

test('connected without the CONNECTED state, or CONNECTED without connected, is not verified', () => {
  assert.equal(status({ read: { state: 'ok', connection: connection({ connected: true, state: 'NOT_CONNECTED' }) } }), 'NOT_LINKED');
  assert.equal(status({ read: { state: 'ok', connection: connection({ connected: false, state: 'CONNECTED' }) } }), 'NOT_LINKED');
});

test('number equality alone never makes a Branch verified; the connection decides', () => {
  const rows = (primaryStatus) => deriveBranchRows([branch('inherit'), custom('same', PRIMARY, true)], PRIMARY, primaryStatus);
  for (const notVerified of ['NOT_LINKED', 'UNAVAILABLE', 'LOADING', 'NOT_CONFIGURED', 'ORDERING_OFF', 'NOT_VISIBLE']) {
    assert.deepEqual(rows(notVerified).map((row) => row.tracking), ['SAME_NUMBER_NOT_VERIFIED', 'SAME_NUMBER_NOT_VERIFIED'], notVerified);
  }
  assert.deepEqual(rows('VERIFIED').map((row) => row.tracking), ['VERIFIED', 'VERIFIED']);
});

test('a number written in another format but with the same digits is the primary number', () => {
  const rows = deriveBranchRows([custom('fmt', '+20 100 555 0100', true)], PRIMARY, 'VERIFIED');
  assert.equal(rows[0].tracking, 'VERIFIED');
});

test('a distinct Branch number is routing-only whatever the primary connection says', () => {
  for (const primaryStatus of ['VERIFIED', 'NOT_LINKED', 'UNAVAILABLE']) {
    const [row] = deriveBranchRows([custom('other', '+201112223344')], PRIMARY, primaryStatus);
    assert.equal(row.tracking, 'ROUTING_ONLY', primaryStatus);
    assert.equal(row.routing, 'CUSTOM');
  }
});

test('routing kinds: inherited, custom, custom-same, none', () => {
  const none = branch('none', { whatsappRouting: { override: null, restaurantNumber: null, effectiveNumber: null, source: 'NONE', matchesRestaurantNumber: false, tracking: 'NONE' } });
  const rows = deriveBranchRows([branch('a'), custom('b', '+201112223344'), custom('c', PRIMARY, true), none], PRIMARY, 'VERIFIED');
  assert.deepEqual(rows.map((row) => row.routing), ['INHERITED', 'CUSTOM', 'CUSTOM_SAME', 'NONE']);
  assert.equal(rows[3].tracking, 'NO_DESTINATION');
  assert.equal(inheritingCount(rows), 1);
  assert.equal(routingOnlyCount(rows), 1);
});

test('with no primary number only a Branch number is a destination, and it stays routing-only', () => {
  const alone = branch('alone', { whatsappNumber: '+201112223344', whatsappRouting: { override: '+201112223344', restaurantNumber: null, effectiveNumber: '+201112223344', source: 'BRANCH', matchesRestaurantNumber: false, tracking: 'NOT_CONNECTED' } });
  const [row] = deriveBranchRows([alone], null, 'NO_NUMBER');
  assert.equal(row.tracking, 'ROUTING_ONLY');
});

test('effective destination after a save: the Branch number, else the primary; and when it counts as a change', () => {
  assert.equal(nextEffectiveNumber('+201112223344', PRIMARY), '+201112223344');
  assert.equal(nextEffectiveNumber(null, PRIMARY), PRIMARY);
  assert.equal(nextEffectiveNumber(null, null), null);
  assert.equal(destinationChanges(PRIMARY, '+20 100 555 0100'), false);
  assert.equal(destinationChanges(PRIMARY, '+201112223344'), true);
  assert.equal(destinationChanges('+201112223344', null), true);
  assert.equal(destinationChanges(null, null), false);
  assert.equal(digitsOf(null), '');
});
