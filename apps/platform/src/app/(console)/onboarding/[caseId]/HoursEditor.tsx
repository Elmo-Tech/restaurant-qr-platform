"use client";

import { Button, Input, Select } from "@/components/ui";
import type { OperationsHours } from "@/lib/api/onboarding";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  MAX_INTERVALS_PER_DAY,
  addInterval,
  copyDayToAll,
  normalizedDays,
  removeInterval,
  setInterval as setIntervalTime,
  withHoursMode,
} from "@/lib/onboarding-operations";

/**
 * Opening hours with the same model as the Staff hours screen: always open, or HH:MM periods per weekday
 * (a closing time at or before the opening time means after midnight). Validity is decided by the server.
 */
export function HoursEditor({
  id,
  hours,
  disabled,
  invalid,
  onChange,
}: {
  id: string;
  hours: OperationsHours | null;
  disabled: boolean;
  invalid: boolean;
  onChange: (hours: OperationsHours | null) => void;
}) {
  const { t } = useI18n();
  const schedule = hours?.mode === "SCHEDULE" ? hours : null;
  return (
    <div className="min-w-0 space-y-3">
      <div className="max-w-xs">
        <label htmlFor={`${id}-mode`} className="mb-1.5 block text-[13px] font-medium text-foreground">
          {t("onboarding.branches.hours.mode")}
        </label>
        <Select
          id={`${id}-mode`}
          value={schedule ? "SCHEDULE" : "ALWAYS_OPEN"}
          disabled={disabled}
          onChange={(event) => onChange(withHoursMode(hours, event.target.value === "SCHEDULE" ? "SCHEDULE" : "ALWAYS_OPEN"))}
        >
          <option value="ALWAYS_OPEN">{t("onboarding.branches.hours.always")}</option>
          <option value="SCHEDULE">{t("onboarding.branches.hours.schedule")}</option>
        </Select>
      </div>
      {schedule ? (
        <>
          <p className="text-xs text-muted-foreground">{t("onboarding.branches.hours.hint")}</p>
          <ul className={invalid ? "space-y-2 rounded-lg border border-danger p-2" : "space-y-2"}>
            {normalizedDays(schedule).map((entry) => {
              const dayName = t(`onboarding.branches.hours.day.${entry.day}` as MessageKey);
              return (
                <li key={entry.day} className="grid min-w-0 gap-2 rounded-lg border border-border bg-surface-2/50 p-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
                  <span className="text-sm font-medium text-foreground">{dayName}</span>
                  <div className="min-w-0 space-y-2">
                    {entry.intervals.length === 0 ? (
                      <p className="text-sm text-muted-foreground">{t("onboarding.branches.hours.closed")}</p>
                    ) : null}
                    {entry.intervals.map((interval, index) => (
                      <div key={index} className="flex flex-wrap items-end gap-2">
                        <label className="block text-xs text-muted-foreground">
                          <span className="mb-1 block">{t("onboarding.branches.hours.opens")}</span>
                          <Input
                            type="time"
                            dir="ltr"
                            className="w-32 text-start"
                            aria-label={`${dayName} — ${t("onboarding.branches.hours.opens")}`}
                            value={interval.opens}
                            disabled={disabled}
                            onChange={(event) => onChange(setIntervalTime(schedule, entry.day, index, "opens", event.target.value))}
                          />
                        </label>
                        <label className="block text-xs text-muted-foreground">
                          <span className="mb-1 block">{t("onboarding.branches.hours.closes")}</span>
                          <Input
                            type="time"
                            dir="ltr"
                            className="w-32 text-start"
                            aria-label={`${dayName} — ${t("onboarding.branches.hours.closes")}`}
                            value={interval.closes}
                            disabled={disabled}
                            onChange={(event) => onChange(setIntervalTime(schedule, entry.day, index, "closes", event.target.value))}
                          />
                        </label>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          aria-label={`${dayName} — ${t("onboarding.branches.hours.removeInterval")}`}
                          onClick={() => onChange(removeInterval(schedule, entry.day, index))}
                        >
                          {t("onboarding.branches.hours.removeInterval")}
                        </Button>
                      </div>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={disabled || entry.intervals.length >= MAX_INTERVALS_PER_DAY}
                        aria-label={`${dayName} — ${t("onboarding.branches.hours.addInterval")}`}
                        onClick={() => onChange(addInterval(schedule, entry.day))}
                      >
                        {t("onboarding.branches.hours.addInterval")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={disabled || entry.intervals.length === 0}
                        aria-label={`${dayName} — ${t("onboarding.branches.hours.copyAll")}`}
                        onClick={() => onChange(copyDayToAll(schedule, entry.day))}
                      >
                        {t("onboarding.branches.hours.copyAll")}
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
