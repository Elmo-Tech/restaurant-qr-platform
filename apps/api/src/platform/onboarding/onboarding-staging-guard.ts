import type { Prisma } from '../../generated/prisma/client';

/**
 * A first upload may create the private directory. Once onboarding assets exist, a missing directory can instead mean a
 * lost shared mount; no later upload may silently recreate it. The operator must verify and restore the correct volume.
 * This is a fail-closed guard, not proof of mount identity: an empty or wrong volume can still contain a directory.
 */
export async function canInitializeOnboardingStaging(
  prisma: Pick<
    Prisma.TransactionClient,
    'onboardingCaseAsset' | 'onboardingCaseMenuImage'
  >,
): Promise<boolean> {
  const [branding, menu] = await Promise.all([
    prisma.onboardingCaseAsset.count(),
    prisma.onboardingCaseMenuImage.count(),
  ]);
  return branding === 0 && menu === 0;
}
