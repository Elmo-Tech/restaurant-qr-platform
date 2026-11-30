'use client';

import { useStaffI18n } from '../../../../../lib/i18n/client';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';

function Chevron({ direction }: { direction: 'previous' | 'next' }) {
  // Drawn for LTR; `rtl:-scale-x-100` mirrors it so "next" always points the way the page reads on.
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={`size-5 shrink-0 ${direction === 'previous' ? 'rtl:-scale-x-100' : '-scale-x-100 rtl:scale-x-100'}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m15 5-7 7 7 7" />
    </svg>
  );
}

export interface HandoffFocusBarProps {
  /** 1-based position in the queue, or null when the focused order is not in it (any more). */
  position: number | null;
  total: number;
  /** The queue group of the focused order ("Ready for handoff"), when it is in one. */
  groupLabel: string | null;
  hasPrevious: boolean;
  hasNext: boolean;
  /** A step or a change just happened: Previous / Next pause briefly, so a double tap is one step. */
  navPaused: boolean;
  /** Why the focused order changed under the person, when it did. */
  notice: { text: string; showContinue: boolean } | null;
  onBack: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onContinue: () => void;
}

/**
 * Phase 4.3: the One-task Focus header -- where this order stands in the Handoff queue, Previous / Next
 * and the way back to the queue, plus the explanation when the order changed under the person. It sits above
 * the existing order detail (`OrderDetailContent`), which keeps the identity, items, modifiers, notes and the
 * one primary action; this bar owns no state and sends no request. Every control is at least 48px tall.
 */
export function HandoffFocusBar({
  position,
  total,
  groupLabel,
  hasPrevious,
  hasNext,
  navPaused,
  notice,
  onBack,
  onPrevious,
  onNext,
  onContinue,
}: HandoffFocusBarProps) {
  const { t } = useStaffI18n();
  return (
    <nav
      aria-label={t('orders.focus.navLabel')}
      data-testid="handoff-focus-bar"
      className="flex flex-shrink-0 flex-col gap-2 border-b border-border bg-muted/40 px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          variant="secondary"
          className="min-h-12 shrink-0 px-3 text-base"
          data-testid="handoff-focus-back"
          onClick={onBack}
        >
          <Chevron direction="previous" />
          {t('orders.focus.back')}
        </Button>
        <p
          aria-live="polite"
          data-testid="handoff-focus-position"
          className="min-w-0 text-end text-sm font-bold leading-tight tabular-nums text-foreground"
        >
          {position !== null ? (
            <>
              <span className="block">{t('orders.focus.position', { position, total })}</span>
              {groupLabel ? <span className="block text-xs font-medium text-muted-foreground">{groupLabel}</span> : null}
            </>
          ) : (
            <span className="block">{t('orders.focus.notInQueue')}</span>
          )}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="secondary"
          className="min-h-12 w-full text-base"
          data-testid="handoff-focus-previous"
          disabled={!hasPrevious || navPaused}
          onClick={onPrevious}
        >
          <Chevron direction="previous" />
          {t('orders.focus.previous')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="min-h-12 w-full text-base"
          data-testid="handoff-focus-next"
          disabled={!hasNext || navPaused}
          onClick={onNext}
        >
          {t('orders.focus.next')}
          <Chevron direction="next" />
        </Button>
      </div>

      {notice ? (
        <div className="flex flex-col gap-2" data-testid="handoff-focus-notice">
          <Alert variant="warning">{notice.text}</Alert>
          {notice.showContinue ? (
            <Button type="button" className="min-h-12 w-full text-base" onClick={onContinue}>
              {t('orders.focus.continue')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
