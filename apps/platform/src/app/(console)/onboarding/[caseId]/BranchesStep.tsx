"use client";

import { Alert, Badge, Button, Card, CardHeader } from "@/components/ui";
import type {
  OnboardingCase,
  OperationsDraft,
  OperationsPatch,
  OperationsProblem,
  RestaurantDraft,
} from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  addBranch,
  branchProblemCodes,
  explainOrdering,
  generalProblemCodes,
  newBranchKey,
  removeBranch,
  updateBranch,
} from "@/lib/onboarding-operations";
import { HoursEditor } from "./HoursEditor";
import { TextField } from "./fields";

const msg = (key: string) => key as MessageKey;

/**
 * Branches & operations (optional): the main branch summary, additional branches with hours, and the ordering
 * section. Everything is a draft saved by the wizard's autosave; the server validates it and decides the ordering
 * preview (this component only displays it). Nothing is created until the restaurant is provisioned.
 */
export function BranchesStep({
  data,
  disabled,
  operations,
  restaurant,
  problems,
  pending,
  onOperations,
  onOpenCustomerStep,
  onOpenModeStep,
}: {
  data: OnboardingCase;
  disabled: boolean;
  operations: OperationsDraft;
  restaurant: RestaurantDraft;
  /** Server problems of the saved draft; empty while edits are still unsaved (they would be stale). */
  problems: readonly OperationsProblem[];
  /** Edits not saved yet: the server preview below may lag behind them. */
  pending: boolean;
  onOperations: (patch: OperationsPatch) => void;
  onOpenCustomerStep: () => void;
  onOpenModeStep: () => void;
}) {
  const { t, fmt } = useI18n();
  if (data.mode === "DEMO") return <Alert tone="info">{t("onboarding.branches.demoNote")}</Alert>;

  const view = data.operations ?? null;
  const limit = view?.limits.maxAdditionalBranches ?? 20;
  const count = operations.branches.length;
  const atLimit = count >= limit;
  const general = generalProblemCodes(problems);
  const hoursProblem = (codes: readonly string[]) => codes.some((code) => code.includes("HOURS"));

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-6">
      <p className="text-sm text-muted-foreground">{t("onboarding.branches.intro")}</p>
      {pending ? (
        <p role="status" aria-live="polite" className="text-[13px] text-muted-foreground">
          {t("onboarding.branches.saving")}
        </p>
      ) : null}
      {problems.length > 0 ? (
        <Alert tone="danger">
          <p className="font-medium">{t("onboarding.branches.problems.title")}</p>
          <ul className="mt-1 list-disc ps-5">
            {general.map((code) => (
              <li key={code}>{t(msg(`onboarding.branches.problem.${code}`))}</li>
            ))}
            {operations.branches.flatMap((branch, index) =>
              branchProblemCodes(problems, branch.key).map((code) => (
                <li key={`${branch.key}-${code}`}>
                  {t("onboarding.branches.branch.title", { n: fmt.number(index + 1) })}: {t(msg(`onboarding.branches.problem.${code}`))}
                </li>
              )),
            )}
          </ul>
        </Alert>
      ) : null}

      <Card>
        <CardHeader title={t("onboarding.branches.primary.title")} description={t("onboarding.branches.primary.hint")} />
        <div className="space-y-4 p-5">
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
            <dt className="text-muted-foreground">{t("onboarding.branches.primary.name")}</dt>
            <dd className="min-w-0 break-words font-medium text-foreground">
              {restaurant.branchName ? <bdi>{restaurant.branchName}</bdi> : t("onboarding.branches.primary.notSet")}
            </dd>
            <dt className="text-muted-foreground">{t("onboarding.branches.primary.address")}</dt>
            <dd className="min-w-0 break-words font-medium text-foreground">
              {restaurant.address ? <bdi>{restaurant.address}</bdi> : t("onboarding.branches.primary.notSet")}
            </dd>
          </dl>
          <button type="button" className="text-sm text-primary-text hover:underline" onClick={onOpenCustomerStep}>
            {t("onboarding.branches.primary.edit")}
          </button>
          <div className="border-t border-border pt-4">
            <h3 className="mb-2 text-sm font-semibold text-foreground">{t("onboarding.branches.hours.title")}</h3>
            <HoursEditor
              id="ob-primary-hours"
              hours={operations.primaryHours}
              disabled={disabled}
              invalid={general.some((code) => code.startsWith("OPS_PRIMARY_HOURS"))}
              onChange={(hours) => onOperations({ primaryHours: hours })}
            />
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader
          title={t("onboarding.branches.list.title")}
          description={t("onboarding.branches.list.hint")}
          action={
            <Button variant="primary" size="sm" disabled={disabled || atLimit} onClick={() => onOperations({ branches: addBranch(operations.branches, newBranchKey(), limit) })}>
              {t("onboarding.branches.add")}
            </Button>
          }
        />
        <div className="space-y-4 p-5">
          <p className="text-[13px] text-muted-foreground" role="status">
            {atLimit
              ? t("onboarding.branches.limitReached", { max: fmt.number(limit) })
              : t("onboarding.branches.limit", { max: fmt.number(limit), count: fmt.number(count) })}
          </p>
          {count === 0 ? <p className="text-sm text-muted-foreground">{t("onboarding.branches.list.empty")}</p> : null}
          <ul className="space-y-4">
            {operations.branches.map((branch, index) => {
              const codes = branchProblemCodes(problems, branch.key);
              const idBase = `ob-branch-${branch.key}`;
              const label = branch.name?.trim() || t("onboarding.branches.branch.untitled");
              const change = (patch: Parameters<typeof updateBranch>[2]) =>
                onOperations({ branches: updateBranch(operations.branches, branch.key, patch) });
              return (
                <li key={branch.key} className="min-w-0 rounded-lg border border-border p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      {t("onboarding.branches.branch.title", { n: fmt.number(index + 1) })} · <bdi>{label}</bdi>
                    </h3>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={disabled}
                      aria-label={t("onboarding.branches.removeNamed", { name: label })}
                      onClick={() => onOperations({ branches: removeBranch(operations.branches, branch.key) })}
                    >
                      {t("onboarding.branches.remove")}
                    </Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id={`${idBase}-name`}
                      label={t("onboarding.branches.branch.name")}
                      value={branch.name}
                      maxLength={100}
                      error={codes.includes("OPS_BRANCH_NAME_INVALID") ? t("onboarding.branches.problem.OPS_BRANCH_NAME_INVALID") : null}
                      onValue={(value) => change({ name: value })}
                    />
                    <TextField
                      id={`${idBase}-phone`}
                      ltr
                      type="tel"
                      label={t("onboarding.branches.branch.phone")}
                      hint={t("onboarding.branches.branch.phoneHint")}
                      value={branch.phone}
                      error={codes.includes("OPS_BRANCH_PHONE_INVALID") ? t("onboarding.branches.problem.OPS_BRANCH_PHONE_INVALID") : null}
                      onValue={(value) => change({ phone: value })}
                    />
                    <TextField
                      id={`${idBase}-address`}
                      className="sm:col-span-2"
                      label={t("onboarding.branches.branch.address")}
                      value={branch.address}
                      maxLength={300}
                      error={codes.includes("OPS_BRANCH_ADDRESS_TOO_LONG") ? t("onboarding.branches.problem.OPS_BRANCH_ADDRESS_TOO_LONG") : null}
                      onValue={(value) => change({ address: value })}
                    />
                    <TextField
                      id={`${idBase}-tz`}
                      ltr
                      label={t("onboarding.branches.branch.timezone")}
                      hint={t("onboarding.branches.branch.timezoneHint")}
                      placeholder={restaurant.timezone ?? ""}
                      value={branch.timezone}
                      error={codes.includes("OPS_BRANCH_TIMEZONE_INVALID") ? t("onboarding.branches.problem.OPS_BRANCH_TIMEZONE_INVALID") : null}
                      onValue={(value) => change({ timezone: value })}
                    />
                  </div>
                  <div className="mt-4 border-t border-border pt-4">
                    <h4 className="mb-2 text-sm font-semibold text-foreground">{t("onboarding.branches.hours.title")}</h4>
                    <HoursEditor
                      id={`${idBase}-hours`}
                      hours={branch.hours}
                      disabled={disabled}
                      invalid={hoursProblem(codes)}
                      onChange={(hours) => change({ hours })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </Card>

      <OrderingSection
        data={data}
        operations={operations}
        pending={pending}
        disabled={disabled}
        onOperations={onOperations}
        onOpenCustomerStep={onOpenCustomerStep}
        onOpenModeStep={onOpenModeStep}
      />
    </fieldset>
  );
}

function OrderingSection({
  data,
  operations,
  pending,
  disabled,
  onOperations,
  onOpenCustomerStep,
  onOpenModeStep,
}: {
  data: OnboardingCase;
  operations: OperationsDraft;
  pending: boolean;
  disabled: boolean;
  onOperations: (patch: OperationsPatch) => void;
  onOpenCustomerStep: () => void;
  onOpenModeStep: () => void;
}) {
  const { t } = useI18n();
  const ordering = data.operations?.ordering;
  const decision = ordering?.decision ?? null;
  const explanation = decision ? explainOrdering(decision) : null;
  const switches = [
    { key: "pickupEnabled", label: "onboarding.branches.ordering.switch.pickup" },
    { key: "deliveryEnabled", label: "onboarding.branches.ordering.switch.delivery" },
    { key: "tableOrderingEnabled", label: "onboarding.branches.ordering.switch.table" },
  ] as const;
  const guestRows = decision
    ? [
        { label: "onboarding.branches.ordering.pickup", on: decision.effective.pickup },
        { label: "onboarding.branches.ordering.delivery", on: decision.effective.delivery },
        { label: "onboarding.branches.ordering.table", on: decision.effective.table },
        { label: "onboarding.branches.ordering.whatsapp", on: decision.effective.whatsapp },
      ]
    : [];

  return (
    <Card>
      <CardHeader title={t("onboarding.branches.ordering.title")} description={t("onboarding.branches.ordering.hint")} />
      <div className="space-y-5 p-5">
        {ordering && ordering.state !== "READY" ? (
          <Alert tone="warning">
            <p>{t(msg(`onboarding.branches.ordering.state.${ordering.state}`))}</p>
            <Button size="sm" className="mt-2" onClick={onOpenModeStep}>
              {t("onboarding.branches.ordering.openMode")}
            </Button>
          </Alert>
        ) : null}

        {decision && explanation ? (
          <>
            {pending ? (
              <p role="status" aria-live="polite" className="text-[13px] text-muted-foreground">
                {t("onboarding.branches.ordering.updating")}
              </p>
            ) : null}
            <div>
              <h3 className="mb-2 text-sm font-semibold text-foreground">{t("onboarding.branches.ordering.preview")}</h3>
              <p className="mb-2 text-xs text-muted-foreground">{t("onboarding.branches.ordering.previewHint")}</p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {guestRows.map((row) => (
                  <li key={row.label} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                    <span className="min-w-0">{t(msg(row.label))}</span>
                    <Badge tone={row.on ? "success" : "neutral"} dot>
                      {row.on ? t("onboarding.branches.ordering.yes") : t("onboarding.branches.ordering.no")}
                    </Badge>
                  </li>
                ))}
              </ul>
              <div className="mt-3 space-y-1.5 text-sm text-foreground">
                <p>{!decision.effective.pickup && !decision.effective.delivery && (decision.switches.pickupEnabled === false && decision.switches.deliveryEnabled === false)
                  ? t("onboarding.branches.ordering.disabled")
                  : t(msg(`onboarding.branches.ordering.pd.${explanation.pickupDelivery}`))}</p>
                <p>{t(msg(`onboarding.branches.ordering.table.${explanation.table}`))}</p>
              </div>
            </div>

            {explanation.numberProblem ? (
              <Alert tone="warning">
                <p className="font-medium">{t(msg(`onboarding.branches.ordering.number.${explanation.numberProblem}`))}</p>
                <p className="mt-1">{t("onboarding.branches.ordering.number.where")}</p>
                <Button size="sm" className="mt-2" onClick={onOpenCustomerStep}>
                  {t("onboarding.branches.ordering.number.open")}
                </Button>
              </Alert>
            ) : null}

            {decision.entitlements.dashboard && decision.entitlements.whatsapp ? (
              <fieldset className="min-w-0">
                <legend className="mb-1 text-sm font-semibold text-foreground">{t("onboarding.branches.ordering.destination.title")}</legend>
                <p className="mb-2 text-xs text-muted-foreground">{t("onboarding.branches.ordering.destination.hint")}</p>
                <div className="flex flex-wrap gap-4">
                  {(["DASHBOARD", "WHATSAPP"] as const).map((value) => {
                    const blocked = value === "WHATSAPP" && !decision.choiceAvailable;
                    const selected = (operations.ordering.destination ?? "DASHBOARD") === value;
                    return (
                      <label key={value} className="inline-flex min-h-10 items-center gap-2 text-sm">
                        <input
                          type="radio"
                          name="ob-destination"
                          className="size-4 accent-[var(--color-primary)]"
                          checked={selected}
                          disabled={disabled || blocked}
                          onChange={() => onOperations({ ordering: { destination: value } })}
                        />
                        {t(msg(`onboarding.branches.ordering.destination.${value}`))}
                      </label>
                    );
                  })}
                </div>
                {!decision.choiceAvailable ? (
                  <p className="mt-1 text-xs text-muted-foreground">{t("onboarding.branches.ordering.destination.needNumber")}</p>
                ) : null}
              </fieldset>
            ) : null}

            <fieldset className="min-w-0">
              <legend className="mb-1 text-sm font-semibold text-foreground">{t("onboarding.branches.ordering.switches.title")}</legend>
              <p className="mb-2 text-xs text-muted-foreground">{t("onboarding.branches.ordering.switches.hint")}</p>
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                {switches.map((item) => (
                  <label key={item.key} className="inline-flex min-h-10 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--color-primary)]"
                      checked={operations.ordering[item.key] !== false}
                      disabled={disabled}
                      onChange={(event) => onOperations({ ordering: { [item.key]: event.target.checked ? null : false } })}
                    />
                    {t(msg(item.label))}
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        ) : null}
      </div>
    </Card>
  );
}
