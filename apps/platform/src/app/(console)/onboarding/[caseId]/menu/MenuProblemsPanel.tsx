"use client";

import { Alert, Badge, Button } from "@/components/ui";
import type { OnboardingMenuDraft } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import { describeMenuProblem, menuProblemTarget, type DescribeContext } from "@/lib/onboarding-menu-problems";
import { languageName } from "@/lib/onboarding-menu-workspace";

const VISIBLE = 6;

/**
 * Everything the API reported about the menu, one actionable sentence each (what is wrong, where, how to fix) with a
 * button that opens the item. Raw server paths are never shown.
 */
export function MenuProblemsPanel({ problems, draft, defaultLocale, onGo }: {
  problems: string[];
  draft: OnboardingMenuDraft;
  defaultLocale: string;
  onGo: (target: { menu: number; category: number | null; product: number | null }) => void;
}) {
  const { t, fmt } = useI18n();
  if (!problems.length) return null;
  const context: DescribeContext = { draft, defaultLocale, number: fmt.number, language: languageName };
  const list = (items: string[], offset: number) => (
    <ul className="mt-2 space-y-2">
      {items.map((problem, i) => {
        const target = menuProblemTarget(problem);
        return (
          <li key={`${offset + i}-${problem}`} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-60">{describeMenuProblem(problem, t, context)}</span>
            {target ? <Button type="button" size="sm" onClick={() => onGo(target)}>{t("onboarding.menuWorkspace.problems.go")}</Button> : null}
          </li>
        );
      })}
    </ul>
  );
  return (
    <Alert tone="warning">
      <p className="font-medium">{t("onboarding.menu.problems")} <Badge tone="warning">{fmt.number(problems.length)}</Badge></p>
      {list(problems.slice(0, VISIBLE), 0)}
      {problems.length > VISIBLE ? (
        <details className="mt-2">
          <summary className="cursor-pointer font-medium">{t("onboarding.menu.moreProblems", { count: fmt.number(problems.length - VISIBLE) })}</summary>
          {list(problems.slice(VISIBLE), VISIBLE)}
        </details>
      ) : null}
    </Alert>
  );
}
