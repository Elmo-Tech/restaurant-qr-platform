/** Onboarding V2 — branches messages. English is the source; Arabic must define exactly the same keys. */
export const branchesEn = {
  "onboarding.branches.pending": "Branches and operations are being prepared.",
} as const;

export const branchesAr: Record<keyof typeof branchesEn, string> = {
  "onboarding.branches.pending": "الفروع والتشغيل قيد التجهيز.",
};
