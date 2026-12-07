import { ApiError } from '../api/errors.ts';

/**
 * Phase 6A-8: what an edit-mode image assignment that failed leaves behind.
 *
 * The choice the person made is never dropped by a failure: it stays selected, so Save can retry exactly that choice
 * (the fields saved before it are already the new baseline, so a retry sends no other write). The only question is
 * whether the assignment *did* happen: the answer of a request that reached the Backend can be lost, and the retry
 * would then be refused as "the current image changed" -- by the Backend's own precondition, because it is the image the
 * person chose. So after an answer that cannot rule that out, the editor reads the image path the Backend holds:
 *
 *  - it equals the chosen image  -> the assignment succeeded: finish as a success, nothing is repeated;
 *  - it is something else        -> not applied: keep the choice, and carry the Backend's path forward as the
 *                                   precondition of the next attempt (never the older path this attempt started from).
 *  - it cannot be read           -> still uncertain: keep the choice, say so, and REMEMBER that it is unresolved
 *                                   (`UnresolvedAssignment`): the next Save reads again BEFORE it sends any assignment
 *                                   (`preflightUnresolvedAssignment`) -- an assignment that may already be applied is
 *                                   never repeated blindly.
 */
export function isUncertainAssignFailure(caught: unknown): boolean {
  if (!(caught instanceof ApiError)) return true; // no answer at all
  // 5xx / gateway: the write may have committed. FOOD_IMAGE_SELECTION_CHANGED is also what a retry gets after a lost
  // success (the current image is no longer the one the request expected), so it cannot be taken at face value either.
  return caught.status >= 500 || caught.status === 408 || caught.code === 'FOOD_IMAGE_SELECTION_CHANGED';
}

export type ImageAssignRecovery =
  /** The Backend holds the chosen image: the assignment did succeed. */
  | { outcome: 'applied'; assetPath: string }
  /** Not applied; the choice stays. `serverAssetPath` is what the Backend holds now (`undefined`: not read). */
  | { outcome: 'kept'; serverAssetPath: string | null | undefined; uncertain: boolean };

export async function reconcileImageAssignment(input: {
  failure: unknown;
  /** The asset path the chosen image resolves to once applied. */
  chosenAssetPath: string;
  /** Reads the image path the Backend holds for the target now; may throw. */
  readServerAssetPath: () => Promise<string | null>;
}): Promise<ImageAssignRecovery> {
  // A definite refusal (a serialization conflict, validation, permission) wrote nothing: no need to ask.
  if (!isUncertainAssignFailure(input.failure)) {
    return { outcome: 'kept', serverAssetPath: undefined, uncertain: false };
  }
  try {
    const serverAssetPath = await input.readServerAssetPath();
    if (serverAssetPath === input.chosenAssetPath) return { outcome: 'applied', assetPath: serverAssetPath };
    return { outcome: 'kept', serverAssetPath, uncertain: false };
  } catch {
    return { outcome: 'kept', serverAssetPath: undefined, uncertain: true };
  }
}

/**
 * What an assignment whose outcome could not be read leaves behind. It belongs to one target and one chosen image: it is
 * only honoured while the same choice is still selected on the same target, so a changed or cancelled choice (or another
 * Product / Category) never inherits it.
 */
export interface UnresolvedAssignment {
  targetId: string;
  chosenAssetPath: string;
  /** The image path the failed attempt expected the target to hold (its precondition). */
  expectedAssetPath: string | null;
}

/** The state to remember after a failed attempt, or `null` when the outcome is known (applied, or definitely not). */
export function unresolvedAfter(
  recovery: ImageAssignRecovery,
  attempt: { targetId: string; chosenAssetPath: string; expectedAssetPath: string | null },
): UnresolvedAssignment | null {
  return recovery.outcome === 'kept' && recovery.uncertain ? { ...attempt } : null;
}

/** An unresolved state applies only to the same target with the same chosen image still selected. */
export function isUnresolvedFor(
  unresolved: UnresolvedAssignment | null,
  targetId: string,
  chosenAssetPath: string,
): unresolved is UnresolvedAssignment {
  return unresolved !== null && unresolved.targetId === targetId && unresolved.chosenAssetPath === chosenAssetPath;
}

export type ImagePreflight =
  /** The Backend holds the chosen image: finish as a success, send nothing. */
  | { outcome: 'applied'; assetPath: string }
  /** The Backend holds what the failed attempt expected: it was not applied; send it with this precondition. */
  | { outcome: 'proceed'; expectedAssetPath: string | null }
  /** The Backend holds a different image (someone else changed it): do not send; explain, and let the person retry. */
  | { outcome: 'conflict'; serverAssetPath: string | null }
  /** Still cannot be read: keep the choice and the unresolved state, write nothing. */
  | { outcome: 'unreadable' };

/** The authoritative read that must precede any further assignment after an unresolved one. */
export async function preflightUnresolvedAssignment(input: {
  unresolved: UnresolvedAssignment;
  readServerAssetPath: () => Promise<string | null>;
}): Promise<ImagePreflight> {
  let serverAssetPath: string | null;
  try {
    serverAssetPath = await input.readServerAssetPath();
  } catch {
    return { outcome: 'unreadable' };
  }
  if (serverAssetPath === input.unresolved.chosenAssetPath) return { outcome: 'applied', assetPath: serverAssetPath };
  if (serverAssetPath === input.unresolved.expectedAssetPath) return { outcome: 'proceed', expectedAssetPath: serverAssetPath };
  return { outcome: 'conflict', serverAssetPath };
}
