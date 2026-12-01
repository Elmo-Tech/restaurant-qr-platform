import { isValidOrderId } from '../orders/handoff-url.ts';

/**
 * Dashboard D2: the entry Branch of a normal Orders or Tables workspace (`?branch=<branchId>`).
 *
 * Contract (documented in `docs/03-ui-ux/wayta-approved/evidence/dashboard-d2/TEST_EVIDENCE.md`):
 * - Orders: `/orders?...&branch=<id>` selects that Branch as the initial Branch filter. Handoff mode
 *   (`?view=handoff&branch=<id>`) already used the same parameter and keeps its own parser.
 * - Tables: `/tables?branch=<id>` selects that Branch on first render instead of the first assigned Branch.
 * - The value is an ENTRY hint only. It is read once on the server page, is never kept in sync afterwards, and
 *   never grants access: it is used only when it is exactly one syntactically safe value AND one of the
 *   Branches `/auth/me` returned for this Membership. A repeated, malformed, unknown or foreign value is
 *   ignored (the page falls back to its normal default). The Backend still authorizes every request.
 */
export function readBranchParam(
  raw: string | string[] | undefined,
  authorizedBranches: readonly { id: string }[],
): string | null {
  const values = (raw === undefined ? [] : Array.isArray(raw) ? raw : [raw]).filter((value) => value !== '');
  if (values.length !== 1 || !isValidOrderId(values[0])) return null;
  return authorizedBranches.some((branch) => branch.id === values[0]) ? values[0] : null;
}
