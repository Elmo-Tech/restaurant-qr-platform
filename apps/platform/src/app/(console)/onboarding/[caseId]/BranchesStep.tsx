"use client";

import type { OnboardingCase } from "@/lib/api/onboarding";
import { Alert } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";

/** Placeholder for the branches and operations step; replaced by its workstream. */
export function BranchesStep({ data: _data, disabled: _disabled }: { data: OnboardingCase; disabled: boolean }) {
  const { t } = useI18n();
  return <Alert tone="info">{t("onboarding.branches.pending")}</Alert>;
}
