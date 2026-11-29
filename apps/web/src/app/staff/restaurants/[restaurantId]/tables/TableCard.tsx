'use client';

import { useEffect, useRef } from 'react';
import { Badge } from '../../../../../components/ui/Badge';
import { Button } from '../../../../../components/ui/Button';
import { ActionMenu, type ActionMenuItem } from '../../../../../components/ui/ActionMenu';
import { IconQr } from '../../../../../components/staff/icons';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import type { TableRow } from '../../../../../lib/tables/types';
import type { SessionCapabilities } from '../../../../../lib/table-sessions/capabilities';
import type { TableBoardRow } from '../../../../../lib/table-sessions/types';
import { attentionGroupOf, type AttentionGroup } from '../../../../../lib/table-sessions/attention-grid';
import { minutesBetween } from '../../../../../lib/table-sessions/use-now';
import { cn } from '../../../../../lib/utils';
import { Money, useDurationLabel } from './SessionBadges';
import type { SessionDrawerIntent } from './SessionDrawer';

/**
 * Tables T2: the card's tone follows its attention group (see `attention-grid.ts`),
 * which is derived ONLY from data the Backend already returned. Only a start-edge
 * accent and the number block carry colour; the card itself stays neutral.
 */
const TONE: Record<AttentionGroup, { accent: string; medallion: string }> = {
  pending: { accent: 'border-s-warning', medallion: 'bg-warning-soft text-warning' },
  occupied: { accent: 'border-s-info', medallion: 'bg-info-soft text-info' },
  available: { accent: 'border-s-success', medallion: 'bg-success-soft text-success' },
  closed: { accent: 'border-s-destructive', medallion: 'bg-destructive-soft text-destructive' },
  inactive: { accent: 'border-s-muted-foreground/40', medallion: 'bg-muted text-muted-foreground' },
  unknown: { accent: 'border-s-primary', medallion: 'bg-accent text-accent-foreground' },
};

/** `aria-disabled` keeps the button focusable (unlike `disabled`), so keyboard focus survives a refresh. */
const PENDING_ACTION = 'aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

export interface TableCardProps {
  table: TableRow;
  /** `loading`: not asked yet; `error`: the lookup failed; `known`: `table.qr` is the answer (null = none). */
  qrState: 'loading' | 'error' | 'known';
  /** Asks the workspace for this table's QR status once the card is on screen. */
  onNeedQr: (tableId: string) => void;
  canManage: boolean;
  /** Sessions board row for this table (null when sessions are not viewable or still loading). */
  board: TableBoardRow | null;
  /** The open session currently shown in the detail workspace. */
  selected?: boolean;
  sessionCaps: SessionCapabilities;
  /**
   * The board is being re-read: Open / Close stay in place (focus and touch targets do not jump on
   * every poll) but are inert until the read settles. The workspace's handlers re-check freshness too.
   */
  actionsPending: boolean;
  /** DEC-038 Restaurant switch: false = guests who scan a table QR see a view-only menu. */
  tableOrderingEnabled: boolean;
  /** Shared minute clock owned by the workspace, so 50 cards do not run 50 timers. */
  now: number;
  onEdit: () => void;
  onViewQr: () => void;
  onOpenSession: () => void;
  onViewSession: (sessionId: string, intent?: SessionDrawerIntent) => void;
  onViewHistory: () => void;
}

/**
 * A scannable table card (Tables T2, Attention-first Grid). Top to bottom:
 *  1. identity: the table number as the largest element, the session lifecycle
 *     (open + how long, or none) next to it, and a quiet QR-code indicator;
 *  2. orders awaiting acceptance, in their own warning band (never counted in the total);
 *  3. the open session's accepted-orders total and order count;
 *  4. three SEPARATE facts that must not be confused: QR ordering (can guests order
 *     from the table QR right now), the table's own availability (inactive), and
 *     the session lifecycle above. A closed session never reads as paid;
 *  5. one primary action, a secondary one, and everything else in an accessible menu.
 * Every action and permission check that existed before is still here.
 */
export function TableCard({
  table,
  qrState,
  onNeedQr,
  canManage,
  board,
  selected = false,
  sessionCaps,
  actionsPending,
  tableOrderingEnabled,
  now,
  onEdit,
  onViewQr,
  onOpenSession,
  onViewSession,
  onViewHistory,
}: TableCardProps) {
  const { t, tp } = useStaffI18n();
  const durationLabel = useDurationLabel();
  const qrKnown = qrState === 'known';
  const hasActiveQr = qrKnown && table.qr !== null && table.qr.status === 'ACTIVE';
  // While the status is not known the QR action stays available (it looks it up on click).
  const qrMayExist = hasActiveQr || !qrKnown;
  const articleRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (qrState !== 'loading') return;
    const element = articleRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      onNeedQr(table.id);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onNeedQr(table.id);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [qrState, table.id, onNeedQr]);

  const open = board?.openSession ?? null;
  const group = attentionGroupOf({ table, board });
  const tone = TONE[group];
  const title = t('tables.card.title', { number: table.tableNumber });
  const pending = open?.pendingOrderCount ?? 0;
  const tableInactive = table.status !== 'ACTIVE' || board?.ordering === 'UNAVAILABLE';
  const qrLabel =
    qrState === 'loading'
      ? t('tables.card.qrChecking')
      : qrState === 'error'
        ? t('tables.card.qrUnavailable')
        : hasActiveQr
          ? t('tables.card.activeQr')
          : t('tables.card.noActiveQr');

  // QR ordering: what a guest scanning this table's QR can do right now. UNAVAILABLE means the
  // table itself is inactive, which the table-availability badge already says.
  const ordering = board && board.ordering !== 'UNAVAILABLE'
    ? board.ordering === 'CLOSED_BY_STAFF'
      ? { label: t('sessions.availability.CLOSED_BY_STAFF'), tone: 'text-destructive border-destructive/30 bg-destructive-soft' }
      : tableOrderingEnabled
        ? { label: t('sessions.availability.AVAILABLE'), tone: 'text-success border-success/30 bg-success-soft' }
        : { label: t('tables.card.viewOnlyMenu'), tone: 'text-muted-foreground border-border bg-muted' }
    : null;

  // ---- frequent actions, always visible ----------------------------------------
  // Enabling / disabling table ordering IS opening / closing the session: the
  // ordering lock follows the session (TABLE_SESSION_SPEC amendment v3), so the
  // two staff actions are the same buttons. Closing keeps its KEEP / REJECT
  // dialog (it runs through the drawer's existing close flow).
  const canViewSession = board !== null && open !== null;
  const canCloseSession = canViewSession && sessionCaps.canClose;
  const canOpenSession =
    board !== null && open === null && board.ordering !== 'UNAVAILABLE' && sessionCaps.canOpen;

  // ---- less frequent actions, in the menu (same conditions as before) --------
  const items: ActionMenuItem[] = [];
  if (board && open) {
    items.push({
      key: 'summary',
      label: t('sessions.action.summary'),
      onSelect: () => onViewSession(open.id, 'summary'),
    });
  }
  if (board) {
    items.push({
      key: 'history',
      label: t('sessions.action.history'),
      onSelect: onViewHistory,
    });
  }
  // While the QR status is not known yet the action stays available (it looks it up on click).
  if (qrMayExist) {
    items.push({ key: 'qr', label: t('tables.card.viewQr'), onSelect: onViewQr });
  }
  if (canManage) {
    items.push({
      key: 'edit',
      label: t('tables.edit'),
      onSelect: onEdit,
    });
  }

  return (
    <article
      ref={articleRef}
      aria-label={title}
      data-attention={group}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'flex min-w-0 flex-col rounded-xl border border-s-4 border-border bg-card shadow-sm transition-shadow hover:shadow-md',
        tone.accent,
        group === 'pending' && 'ring-1 ring-warning/40',
        group === 'inactive' && 'bg-muted/30',
        selected && 'ring-2 ring-primary',
      )}
    >
      {/* identity: number, lifecycle, QR code */}
      <div className="flex items-start gap-3 p-4 pb-3">
        <div
          aria-hidden="true"
          className={cn(
            'flex h-14 min-w-14 max-w-[7.5rem] flex-shrink-0 flex-col items-center justify-center rounded-xl px-2',
            tone.medallion,
          )}
        >
          <span className="text-[10px] font-semibold leading-none opacity-80">{t('tables.card.caption')}</span>
          <bdi dir="auto" className="mt-1 block max-w-full truncate text-xl font-bold leading-none tabular-nums">
            {table.tableNumber}
          </bdi>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="sr-only">{title}</h3>
              {board ? (
                open ? (
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-info">
                    <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full bg-info" />
                    <span className="truncate">{t('sessions.status.OPEN')}</span>
                  </p>
                ) : (
                  <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                    <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full border border-muted-foreground/60" />
                    <span className="truncate">{t('sessions.noOpenSession')}</span>
                  </p>
                )
              ) : null}
              {open ? (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <span className="sr-only">{t('sessions.detail.duration')}: </span>
                  <bdi dir="auto" className="font-medium text-foreground">
                    {durationLabel(minutesBetween(open.openedAt, now))}
                  </bdi>
                </p>
              ) : null}
            </div>
            <span
              role="img"
              aria-label={qrLabel}
              title={qrLabel}
              className={cn(
                'flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md',
                !qrKnown
                  ? cn('bg-muted text-muted-foreground/60', qrState === 'loading' && 'animate-pulse')
                  : hasActiveQr
                    ? 'bg-muted text-muted-foreground'
                    : 'bg-warning-soft text-warning',
              )}
            >
              <IconQr className="h-4 w-4" />
            </span>
          </div>
        </div>
      </div>

      {/* orders awaiting acceptance: their own band, never part of the total */}
      {pending > 0 ? (
        <p className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-semibold text-warning">
          <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full bg-warning" />
          {tp('sessions.card.pending', pending)}
        </p>
      ) : null}

      {/* the open session's accepted orders */}
      {open ? (
        <div className="mx-4 mb-3 flex items-end justify-between gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-[11px] font-medium text-muted-foreground">
              {t('sessions.card.acceptedTotal')}
            </p>
            <p className="truncate text-lg font-bold leading-tight text-foreground">
              <Money amount={open.totals.acceptedTotal} currency={open.currencyCode} />
            </p>
          </div>
          <p className="flex-shrink-0 pb-0.5 text-xs font-medium text-foreground">
            {tp('sessions.card.orders', open.orderCount)}
          </p>
        </div>
      ) : board?.ordering === 'CLOSED_BY_STAFF' ? (
        <p className="mx-4 mb-3 text-xs text-muted-foreground">{t('sessions.availabilityHint.CLOSED_BY_STAFF')}</p>
      ) : null}

      {/* QR ordering and table availability: separate facts from the session lifecycle above */}
      {ordering || tableInactive ? (
        <div className="mx-4 mb-3 flex flex-wrap items-center gap-1.5">
          {ordering ? (
            <span
              className={cn(
                'inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
                ordering.tone,
              )}
            >
              <IconQr className="h-3.5 w-3.5 flex-shrink-0" />
              <span className="sr-only">{t('tables.card.qrOrdering')}: </span>
              <span className="truncate">{ordering.label}</span>
            </span>
          ) : null}
          {tableInactive ? (
            <Badge variant="neutral" dot>
              {t('tables.card.inactive')}
            </Badge>
          ) : null}
        </div>
      ) : null}

      {/* actions: the frequent ones are buttons, the rest live in the menu */}
      <div className="mt-auto flex items-center gap-2 border-t border-border p-3">
        {open && canViewSession ? (
          <>
            <Button className="min-w-0 flex-1 px-2" onClick={() => onViewSession(open.id)}>
              <span className="truncate">
                {pending > 0 ? t('tables.card.reviewPending') : t('sessions.action.view')}
              </span>
            </Button>
            {canCloseSession ? (
              <Button
                variant="secondary"
                className={cn('min-w-0 flex-1 px-2', PENDING_ACTION)}
                title={t('tables.card.closeHint')}
                aria-disabled={actionsPending || undefined}
                onClick={() => {
                  if (!actionsPending) onViewSession(open.id, 'close');
                }}
              >
                <span className="truncate">{t('sessions.action.close')}</span>
              </Button>
            ) : null}
          </>
        ) : canOpenSession ? (
          <Button
            className={cn('min-w-0 flex-1 px-2', PENDING_ACTION)}
            title={t('tables.card.openHint')}
            aria-disabled={actionsPending || undefined}
            onClick={() => {
              if (!actionsPending) onOpenSession();
            }}
          >
            <span className="truncate">{t('sessions.action.open')}</span>
          </Button>
        ) : (
          <span className="flex-1" />
        )}
        <ActionMenu label={t('tables.card.moreAria', { number: table.tableNumber })} items={items} />
      </div>
    </article>
  );
}
