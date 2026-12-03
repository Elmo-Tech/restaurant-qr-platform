"use client";

import type { OnboardingCase, OnboardingMenuDraft, RestaurantDraft } from "@/lib/api/onboarding";
import { Alert, Badge } from "@/components/ui";
import { useI18n } from "@/lib/i18n/client";
import { hasStagedImport, menuProblemText } from "@/lib/onboarding-menu";
import { ImportReviewPanel } from "./menu/ImportReviewPanel";
import { MenuWorkspace } from "./menu/MenuWorkspace";
import { MenuLanguageNotice } from "./MenuLanguageNotice";

const EMPTY_DRAFT: OnboardingMenuDraft = { menus: [] };
const NO_PROBLEMS: string[] = [];

export function MenuStep({ data, restaurant, draft, disabled, grantDisabled, busy, saving, dirty, expired, saveProblems = NO_PROBLEMS, onChange, onImport, onReview, onDiscard, onGrant, onRevoke, onRecover, onOpenModeStep }: {
  data: OnboardingCase;
  restaurant: RestaurantDraft;
  draft: OnboardingMenuDraft | null;
  disabled: boolean;
  grantDisabled: boolean;
  busy: boolean;
  saving: boolean;
  dirty: boolean;
  expired: boolean;
  /** Problem paths of the last refused save (shown until the next edit); the server's own apply to the saved draft. */
  saveProblems?: string[];
  /** `confirmImageReplacements`: keys of items whose existing image the operator explicitly confirmed replacing. */
  onChange: (draft: OnboardingMenuDraft, confirmImageReplacements?: string[]) => void;
  onImport: (files: readonly File[]) => Promise<boolean>;
  onReview: () => void;
  onDiscard: () => Promise<boolean>;
  onGrant: (reason: string) => Promise<boolean>;
  onRevoke: (reason: string) => Promise<boolean>;
  onRecover: (reason: string) => Promise<boolean>;
  /** Opens the Mode step, where the package (and so Menu import) is chosen. */
  onOpenModeStep: () => void;
}) {
  const staged = hasStagedImport(data);
  const editable = !disabled && !busy && !expired;
  // Problems of the saved draft are stale while edits are unsaved; a refused save names the items to fix instead.
  const problems = dirty ? saveProblems : data.problems.menu;
  return (
    <div className="min-w-0 space-y-4" aria-busy={busy}>
      <ImportReviewPanel data={data} draft={draft} disabled={disabled} grantDisabled={grantDisabled} busy={busy} saving={saving} dirty={dirty}
        expired={expired} onImport={onImport} onReview={onReview} onDiscard={onDiscard} onGrant={onGrant} onRevoke={onRevoke}
        onRecover={onRecover} onOpenModeStep={onOpenModeStep} />
      <MenuLanguageNotice notes={data.menuLanguageNotes} />
      <MenuWorkspace key={`${staged}:${data.importExpiresAt ?? ""}`} caseId={data.id} draft={draft ?? EMPTY_DRAFT} restaurant={restaurant}
        disabled={!editable} imagesEnabled={editable && (data.mode === "REAL" || data.mode === "TRIAL")} revision={data.revision}
        problems={problems} saving={saving} dirty={dirty} onChange={onChange} />
    </div>
  );
}

export function MenuProblems({ problems }: { problems: string[] }) {
  const { t, fmt } = useI18n();
  if (!problems.length) return null;
  const list = (items: string[]) => (
    <ul className="mt-2 list-disc space-y-1 ps-5">
      {items.map((problem, i) => <li key={`${problem}-${i}`}>{menuProblemText(problem, t, fmt.number)}</li>)}
    </ul>
  );
  return (
    <Alert tone="warning">
      <p className="font-medium">{t("onboarding.menu.problems")} <Badge tone="warning">{fmt.number(problems.length)}</Badge></p>
      {list(problems.slice(0, 6))}
      {problems.length > 6 ? <details className="mt-2">
        <summary className="cursor-pointer font-medium">{t("onboarding.menu.moreProblems", { count: fmt.number(problems.length - 6) })}</summary>
        {list(problems.slice(6))}
      </details> : null}
    </Alert>
  );
}
