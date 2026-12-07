import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../api/errors.ts';
import { menuImportErrorKey } from './access.ts';
import { classifyApprovalFailure, decideAfterFailure, decideFromStatus } from './approval-recovery.ts';

const apiError = (status, code) => new ApiError(status, { error: { code, message: 'refused' } });

test('an answer that says the job is already approved or not ready is named, not generic', () => {
  assert.equal(classifyApprovalFailure(apiError(409, 'IMPORT_ALREADY_APPROVED')), 'already-approved');
  assert.equal(classifyApprovalFailure(apiError(409, 'IMPORT_NOT_READY')), 'not-ready');
  assert.equal(menuImportErrorKey(apiError(409, 'IMPORT_ALREADY_APPROVED')), 'import.error.alreadyApproved');
  assert.equal(menuImportErrorKey(apiError(409, 'IMPORT_NOT_READY')), 'import.error.notReady');
});

test('definite refusals are safe to retry; a lost or server-side failure is uncertain', () => {
  for (const [status, code] of [[422, 'IMPORT_DRAFT_INCOMPLETE'], [403, 'PERMISSION_DENIED'], [403, 'CSRF_VALIDATION_FAILED'],
    [409, 'FOOD_IMAGE_SELECTION_CHANGED'], [400, 'VALIDATION_ERROR'], [429, 'RATE_LIMITED']]) {
    assert.equal(classifyApprovalFailure(apiError(status, code)), 'rejected', `${status} ${code}`);
  }
  for (const [status, code] of [[500, 'INTERNAL_ERROR'], [502, 'BAD_GATEWAY'], [503, 'SERVICE_UNAVAILABLE'], [504, 'GATEWAY_TIMEOUT'], [408, 'TIMEOUT']]) {
    assert.equal(classifyApprovalFailure(apiError(status, code)), 'uncertain', `${status} ${code}`);
  }
  assert.equal(classifyApprovalFailure(new TypeError('Failed to fetch')), 'uncertain');
  assert.equal(classifyApprovalFailure(Object.assign(new Error('aborted'), { name: 'AbortError' })), 'uncertain');
});

test('the job status decides: approved finishes, ready allows a retry, anything else closes the review', () => {
  for (const failure of ['already-approved', 'not-ready', 'rejected', 'uncertain']) {
    assert.deepEqual(decideAfterFailure(failure, 'APPROVED'), { action: 'finish-approved' }, failure);
    assert.deepEqual(decideAfterFailure(failure, 'READY_FOR_REVIEW'), { action: 'allow-retry' }, failure);
    assert.deepEqual(decideAfterFailure(failure, 'DISCARDED'), { action: 'closed', status: 'DISCARDED' }, failure);
    assert.deepEqual(decideAfterFailure(failure, 'FAILED'), { action: 'closed', status: 'FAILED' }, failure);
    assert.deepEqual(decideAfterFailure(failure, 'PROCESSING'), { action: 'closed', status: 'PROCESSING' }, failure);
  }
});

test('when the status cannot be read, only a definite refusal may retry; every other failure locks approval', () => {
  assert.deepEqual(decideAfterFailure('rejected', null), { action: 'allow-retry' });
  assert.deepEqual(decideAfterFailure('uncertain', null), { action: 'lock' });
  assert.deepEqual(decideAfterFailure('already-approved', null), { action: 'lock' });
  assert.deepEqual(decideAfterFailure('not-ready', null), { action: 'lock' });
  // "Refresh status" with a failed read keeps the lock.
  assert.deepEqual(decideFromStatus(null), { action: 'lock' });
  assert.deepEqual(decideFromStatus('READY_FOR_REVIEW'), { action: 'allow-retry' });
});
