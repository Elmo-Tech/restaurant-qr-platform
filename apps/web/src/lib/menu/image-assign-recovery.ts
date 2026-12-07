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
 *  - it cannot be read           -> still uncertain: keep the choice, say so; the next Save checks again.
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
