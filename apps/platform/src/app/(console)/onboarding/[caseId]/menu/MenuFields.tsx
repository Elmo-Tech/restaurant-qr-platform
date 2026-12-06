"use client";

import { useId, type ReactNode, type TextareaHTMLAttributes } from "react";
import { Input, Label } from "@/components/ui";
import { cn } from "@/lib/utils";

/** The same control look as `Input` for multi-line text (the console UI kit has no textarea). */
export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cn(
        "min-h-20 w-full rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/25 disabled:opacity-60 motion-reduce:transition-none",
        className,
      )}
    />
  );
}

/** A labelled area with an optional hint and a per-field problem, wired for assistive technology. */
export function MenuField({ id, label, hint, error, children, className }: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: (aria: { "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode;
  className?: string;
}) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("min-w-0", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({ "aria-describedby": described, "aria-invalid": error ? true : undefined })}
      {hint ? <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-danger">{error}</p> : null}
    </div>
  );
}

/** A titled group of fields inside the item editor. */
export function Section({ title, hint, action, children, id }: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  const heading = id ? `${id}-title` : undefined;
  return (
    <section id={id} aria-labelledby={heading} className="min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={heading} className="text-sm font-semibold text-foreground">{title}</h3>
          {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** The text direction of a content language (the console may be in the other direction). */
export const contentDir = (locale: string): "rtl" | "ltr" => (["ar", "fa", "he", "ur"].includes(locale.split("-")[0] ?? "") ? "rtl" : "ltr");

/** A price as typed (decimal string, never a float); the currency is part of the label. */
export function PriceField({ value, onChange, currency, disabled, label, error, hint }: {
  value: string;
  onChange: (value: string) => void;
  currency: string | null;
  disabled: boolean;
  label: ReactNode;
  error?: string | null;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <MenuField id={id} label={<>{label} {currency ? <bdi>({currency})</bdi> : null}</>} error={error} hint={hint}>
      {(aria) => (
        <Input id={id} value={value} maxLength={15} inputMode="decimal" autoComplete="off" dir="ltr" disabled={disabled}
          className={cn("text-start", error && "border-danger")} onChange={(event) => onChange(event.target.value)} {...aria} />
      )}
    </MenuField>
  );
}
