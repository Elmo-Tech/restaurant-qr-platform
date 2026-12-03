/** Onboarding V2 — menuWorkspace messages. English is the source; Arabic must define exactly the same keys. */
export const menuWorkspaceEn = {
  "onboarding.menuWorkspace.pending": "The menu workspace is being prepared.",
} as const;

export const menuWorkspaceAr: Record<keyof typeof menuWorkspaceEn, string> = {
  "onboarding.menuWorkspace.pending": "مساحة عمل المنيو قيد التجهيز.",
};
