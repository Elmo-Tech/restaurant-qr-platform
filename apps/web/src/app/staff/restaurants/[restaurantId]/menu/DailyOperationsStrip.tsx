'use client';

import { useStaffI18n } from '../../../../../lib/i18n/client';
import type { DailyOperationsCounts, OperationsChip } from '../../../../../lib/menu/daily-operations';
import { Button } from '../../../../../components/ui/Button';

/**
 * Phase 6A-3 (Concept D): a compact "needs attention" strip above the Product list -- how many products of the scope
 * on screen are temporarily sold out and how many are hidden from the guest menu. Two independent facts, two chips;
 * a product that is both is counted in both. Each chip is a plain toggle for the list's EXISTING filter (a read, so
 * read-only members get it too), never a mutation. The counts are derived by `deriveDailyOperations` from the loaded,
 * current list only; the parent renders nothing while they are unknown. Not a dashboard: no chart, no stock figure.
 */
export function DailyOperationsStrip({
  counts,
  active,
  onToggle,
}: {
  counts: DailyOperationsCounts;
  active: Record<OperationsChip, boolean>;
  onToggle: (chip: OperationsChip) => void;
}) {
  const { t } = useStaffI18n();
  const chips: { chip: OperationsChip; count: number; label: string; dot: string }[] = [
    { chip: 'soldOut', count: counts.soldOut, label: t('menu.ops.soldOut', { count: counts.soldOut }), dot: 'bg-destructive' },
    { chip: 'hidden', count: counts.hidden, label: t('menu.ops.hidden', { count: counts.hidden }), dot: 'bg-muted-foreground/60' },
  ];
  return (
    <div
      role="group"
      aria-label={t('menu.ops.label')}
      data-testid="daily-operations-strip"
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-2"
    >
      <span className="px-1 text-xs font-medium text-muted-foreground">{t('menu.ops.label')}</span>
      {chips
        .filter(({ count }) => count > 0)
        .map(({ chip, label, dot }) => (
          <Button
            key={chip}
            type="button"
            variant="secondary"
            size="sm"
            aria-pressed={active[chip]}
            onClick={() => onToggle(chip)}
            className={`h-auto min-h-8 whitespace-normal py-1.5 text-start max-lg:min-h-11 ${
              active[chip] ? 'border-primary bg-accent text-accent-foreground' : ''
            }`}
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${dot}`} />
            <span>{label}</span>
          </Button>
        ))}
    </div>
  );
}
