import { ApiError } from '../api/errors.ts';
import type { ImportStatus } from './types.ts';

/**
 * Phase 6A-8: what the review may do after an approval that did not come back as a success.
 *
 * Approval is not idempotent on the Backend: the first request claims the job (`READY_FOR_REVIEW` -> `APPROVED`)
 * and every later one is refused with `IMPORT_ALREADY_APPROVED`. So a lost answer cannot be told from a refusal by
 * the answer alone: the review reads the job's own status (the one authoritative fact) before it allows another write.
 * The Backend keeps its own guard; this is about never *asking* for a second approval blindly, and about telling the
 * person what happened instead of a generic failure.
 */
export type ApprovalFailure =
  /** `IMPORT_ALREADY_APPROVED`: some request already approved the job (this screen's earlier one, or another tab). */
  | 'already-approved'
  /** `IMPORT_NOT_READY`: the job is not waiting for review any more (discarded, failed, still reading). */
  | 'not-ready'
  /** A definite refusal (validation, permission, image selection...): nothing was written, a retry is safe. */
  | 'rejected'
  /** No answer, or a server / gateway failure: the approval may have been committed. */
  | 'uncertain';

export function classifyApprovalFailure(caught: unknown): ApprovalFailure {
  if (!(caught instanceof ApiError)) return 'uncertain'; // network failure, aborted, unparsable
  if (caught.code === 'IMPORT_ALREADY_APPROVED') return 'already-approved';
  if (caught.code === 'IMPORT_NOT_READY') return 'not-ready';
  if (caught.status >= 500 || caught.status === 408) return 'uncertain';
  return 'rejected';
}

export type RecoveryDecision =
  /** The job is approved: show the finished state (the counts are unknown when the answer was lost). */
  | { action: 'finish-approved' }
  /** The job is no longer waiting for review: nothing more can be added from this screen. */
  | { action: 'closed'; status: ImportStatus }
  /** The job is still waiting: nothing was added, approving again is safe. */
  | { action: 'allow-retry' }
  /** The status could not be read after an uncertain answer: approving stays locked until it can. */
  | { action: 'lock' };

/**
 * `status` is the job status read after the failure, `null` when that read failed too. A definite refusal that
 * cannot be double-checked still allows a retry (nothing was written); anything else that cannot be checked locks.
 */
export function decideAfterFailure(failure: ApprovalFailure, status: ImportStatus | null): RecoveryDecision {
  if (status === 'APPROVED') return { action: 'finish-approved' };
  if (status === 'READY_FOR_REVIEW') return { action: 'allow-retry' };
  if (status !== null) return { action: 'closed', status };
  return failure === 'rejected' ? { action: 'allow-retry' } : { action: 'lock' };
}

/** The same decision for a plain "Refresh status" press (there is no failure to weigh, only the status). */
export function decideFromStatus(status: ImportStatus | null): RecoveryDecision {
  return decideAfterFailure('uncertain', status);
}
