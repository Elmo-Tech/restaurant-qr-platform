import { Logger } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import {
  brandingProblems,
  buildBrandingView,
  type BrandingProblem,
  type BrandingView,
  type DiscardReason,
} from './onboarding-branding';
import type { OnboardingStatusKey } from './onboarding-transitions';

type AssetClient = Pick<Prisma.TransactionClient, 'onboardingCaseAsset'>;

const logger = new Logger('OnboardingBranding');

/**
 * Moves every staged-but-unattached asset of a case to DISCARDED (a durable cleanup record; the files are removed
 * by the cleanup sweep or right away by the caller). Used by cancel / archive / delivery. It never touches an
 * ATTACHED asset, so a file that already belongs to a restaurant is never affected.
 *
 * Inside a case transaction pass the transaction client (atomic with the case change). Outside one, a failure is
 * logged and swallowed: the cancellation has already committed and the sweep discards the rows of every cancelled
 * or delivered case anyway.
 */
export async function discardCaseAssets(
  client: AssetClient,
  caseId: string,
  reason: Extract<DiscardReason, 'CASE_CANCELLED' | 'CASE_DELIVERED'>,
  options: { swallow?: boolean } = {},
): Promise<void> {
  try {
    await client.onboardingCaseAsset.updateMany({
      where: { caseId, status: 'STAGED' },
      data: {
        status: 'DISCARDED',
        discardedAt: new Date(),
        discardReason: reason,
      },
    });
  } catch (error) {
    if (!options.swallow) throw error;
    logger.warn(`Could not discard staged branding of case ${caseId}.`);
  }
}

/** The console view of a case's branding (never a path), plus the non-blocking warnings. */
export async function loadBrandingView(
  client: AssetClient,
  facts: {
    id: string;
    status: OnboardingStatusKey;
    restaurantId: string | null;
    restaurantProvisionedAt: Date | null;
  },
  now = new Date(),
): Promise<{ view: BrandingView; problems: BrandingProblem[] }> {
  const rows = await client.onboardingCaseAsset.findMany({
    where: {
      caseId: facts.id,
      OR: [{ status: { not: 'DISCARDED' } }, { discardReason: 'EXPIRED' }],
    },
    select: {
      id: true,
      kind: true,
      status: true,
      contentType: true,
      sizeBytes: true,
      width: true,
      height: true,
      stagedAt: true,
      expiresAt: true,
      discardReason: true,
      discardedAt: true,
    },
  });
  const caseFacts = {
    status: facts.status,
    provisioned: !!facts.restaurantId || !!facts.restaurantProvisionedAt,
  };
  const view = buildBrandingView(rows, caseFacts, now);
  return { view, problems: brandingProblems(view, caseFacts) };
}
