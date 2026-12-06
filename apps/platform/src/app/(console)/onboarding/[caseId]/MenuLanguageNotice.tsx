"use client";

import { Alert } from "@/components/ui";
import type { OnboardingCase } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";

const LANGUAGE_NAME = { ar: "onboarding.menu.language.ar", en: "onboarding.menu.language.en" } as const;

/**
 * Non-blocking explanation of how the draft's languages meet the restaurant's languages. Nothing here changes the
 * restaurant: no language is ever enabled and no text is ever translated (see `onboarding-menu-locales.ts`).
 */
export function MenuLanguageNotice({ notes }: { notes: OnboardingCase["menuLanguageNotes"] }) {
  const { t, fmt } = useI18n();
  if (!notes || (notes.ignoredLocales.length === 0 && notes.missingDefaultCount === 0)) return null;
  const languages = notes.ignoredLocales
    .map((code) => (code in LANGUAGE_NAME ? t(LANGUAGE_NAME[code as keyof typeof LANGUAGE_NAME]) : code))
    .join(t("onboarding.menu.language.separator"));
  return (
    <Alert tone="info" className="space-y-1.5">
      {notes.ignoredLocales.length > 0 ? <p>{t("onboarding.menu.language.ignored", { languages })}</p> : null}
      {notes.missingDefaultCount > 0 ? <p>{t("onboarding.menu.language.missingDefault", { count: fmt.number(notes.missingDefaultCount) })}</p> : null}
    </Alert>
  );
}
