import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/errors.ts';
import {
  isUncertainAssignFailure, reconcileImageAssignment, unresolvedAfter, isUnresolvedFor, preflightUnresolvedAssignment,
} from './image-assign-recovery.ts';

const apiError = (status, code) => new ApiError(status, { error: { code, message: 'refused' } });
const CHOSEN = '/media/library-1.png';

test('only a definite refusal rules out that the image was applied', () => {
  assert.equal(isUncertainAssignFailure(apiError(409, 'FOOD_IMAGE_CHANGED')), false, 'a serialization conflict rolled back');
  assert.equal(isUncertainAssignFailure(apiError(403, 'PERMISSION_DENIED')), false);
  assert.equal(isUncertainAssignFailure(apiError(404, 'MENU_IMAGE_TARGET_NOT_FOUND')), false);
  assert.equal(isUncertainAssignFailure(apiError(503, 'SERVICE_UNAVAILABLE')), true);
  assert.equal(isUncertainAssignFailure(apiError(504, 'GATEWAY_TIMEOUT')), true);
  assert.equal(isUncertainAssignFailure(new TypeError('Failed to fetch')), true);
  // The Backend answers this when the current image is no longer the one the request expected -- also after a lost success.
  assert.equal(isUncertainAssignFailure(apiError(409, 'FOOD_IMAGE_SELECTION_CHANGED')), true);
});

test('a definite refusal keeps the choice without reading anything', async () => {
  let reads = 0;
  const result = await reconcileImageAssignment({
    failure: apiError(409, 'FOOD_IMAGE_CHANGED'), chosenAssetPath: CHOSEN,
    readServerAssetPath: async () => { reads += 1; return null; },
  });
  assert.deepEqual(result, { outcome: 'kept', serverAssetPath: undefined, uncertain: false });
  assert.equal(reads, 0);
});

test('a lost answer whose write did commit is a success: nothing is repeated', async () => {
  const result = await reconcileImageAssignment({
    failure: new TypeError('Failed to fetch'), chosenAssetPath: CHOSEN, readServerAssetPath: async () => CHOSEN,
  });
  assert.deepEqual(result, { outcome: 'applied', assetPath: CHOSEN });
});

test('a failure that did not commit keeps the choice and carries the Backend path forward', async () => {
  assert.deepEqual(
    await reconcileImageAssignment({ failure: apiError(503, 'SERVICE_UNAVAILABLE'), chosenAssetPath: CHOSEN, readServerAssetPath: async () => null }),
    { outcome: 'kept', serverAssetPath: null, uncertain: false });
  assert.deepEqual(
    await reconcileImageAssignment({ failure: apiError(409, 'FOOD_IMAGE_SELECTION_CHANGED'), chosenAssetPath: CHOSEN, readServerAssetPath: async () => '/media/other.png' }),
    { outcome: 'kept', serverAssetPath: '/media/other.png', uncertain: false });
});

test('when the Backend path cannot be read the choice is kept and the outcome stays uncertain', async () => {
  const result = await reconcileImageAssignment({
    failure: new TypeError('Failed to fetch'), chosenAssetPath: CHOSEN, readServerAssetPath: async () => { throw new Error('offline'); },
  });
  assert.deepEqual(result, { outcome: 'kept', serverAssetPath: undefined, uncertain: true });
});

const attempt = { targetId: 'p-1', chosenAssetPath: CHOSEN, expectedAssetPath: null };

test('only an uncertain, unreadable outcome leaves an unresolved assignment behind', () => {
  assert.deepEqual(unresolvedAfter({ outcome: 'kept', serverAssetPath: undefined, uncertain: true }, attempt), attempt);
  assert.equal(unresolvedAfter({ outcome: 'kept', serverAssetPath: null, uncertain: false }, attempt), null, 'read: not applied');
  assert.equal(unresolvedAfter({ outcome: 'kept', serverAssetPath: undefined, uncertain: false }, attempt), null, 'definite refusal');
  assert.equal(unresolvedAfter({ outcome: 'applied', assetPath: CHOSEN }, attempt), null);
});

test('an unresolved assignment applies only to the same target and the same chosen image', () => {
  assert.equal(isUnresolvedFor(attempt, 'p-1', CHOSEN), true);
  assert.equal(isUnresolvedFor(attempt, 'p-2', CHOSEN), false);
  assert.equal(isUnresolvedFor(attempt, 'p-1', '/media/other.png'), false);
  assert.equal(isUnresolvedFor(null, 'p-1', CHOSEN), false);
});

test('preflight: the Backend holds the chosen image -> applied (nothing is sent)', async () => {
  assert.deepEqual(
    await preflightUnresolvedAssignment({ unresolved: attempt, readServerAssetPath: async () => CHOSEN }),
    { outcome: 'applied', assetPath: CHOSEN });
});

test('preflight: the Backend still holds what the attempt expected -> proceed with that precondition', async () => {
  assert.deepEqual(
    await preflightUnresolvedAssignment({ unresolved: attempt, readServerAssetPath: async () => null }),
    { outcome: 'proceed', expectedAssetPath: null });
  assert.deepEqual(
    await preflightUnresolvedAssignment({
      unresolved: { ...attempt, expectedAssetPath: '/media/old.png' }, readServerAssetPath: async () => '/media/old.png',
    }),
    { outcome: 'proceed', expectedAssetPath: '/media/old.png' });
});

test('preflight: a different image is confirmed -> conflict, carrying the path the next attempt must expect', async () => {
  assert.deepEqual(
    await preflightUnresolvedAssignment({ unresolved: attempt, readServerAssetPath: async () => '/media/someone-else.png' }),
    { outcome: 'conflict', serverAssetPath: '/media/someone-else.png' });
  assert.deepEqual(
    await preflightUnresolvedAssignment({
      unresolved: { ...attempt, expectedAssetPath: '/media/old.png' }, readServerAssetPath: async () => null,
    }),
    { outcome: 'conflict', serverAssetPath: null }, 'the image was removed elsewhere');
});

test('preflight: an unreadable Backend stays unresolved and decides nothing', async () => {
  assert.deepEqual(
    await preflightUnresolvedAssignment({ unresolved: attempt, readServerAssetPath: async () => { throw new Error('offline'); } }),
    { outcome: 'unreadable' });
});
