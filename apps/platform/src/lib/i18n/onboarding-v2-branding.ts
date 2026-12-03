/** Onboarding V2 — branding messages. English is the source; Arabic must define exactly the same keys. */
export const brandingEn = {
  "onboarding.branding.pending": "Branding is being prepared.",
} as const;

export const brandingAr: Record<keyof typeof brandingEn, string> = {
  "onboarding.branding.pending": "الهوية البصرية قيد التجهيز.",
};
