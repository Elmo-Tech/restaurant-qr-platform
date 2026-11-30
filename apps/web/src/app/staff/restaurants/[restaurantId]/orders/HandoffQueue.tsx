'use client';

import { useStaffI18n } from '../../../../../lib/i18n/client';
import { localizedName } from '../../../../../lib/i18n/localized-name';
import type { AuthContextBranch } from '../../../../../lib/auth/types';
import type { HandoffQueue as HandoffQueueModel } from '../../../../../lib/orders/handoff-queue';
import type { OrderListItem } from '../../../../../lib/orders/types';
import { formatElapsedAge } from '../../../../../lib/orders/order-views';
import { nextStepFor } from '../../../../../lib/orders/transitions';
import { Alert } from '../../../../../components/ui/Alert';
import { Card } from '../../../../../components/ui/Card';
import { LoadingState } from '../../../../../components/ui/LoadingState';
import { ALL_BRANCHES } from './OrdersFilterBar';
import { OrderTypeBadge } from './OrderTypeBadge';
import { StatusBadge, statusAccentClass } from './StatusBadge';

const GRID_CLASS = 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3';
/** Desktop split: the queue is one narrow column beside the detail pane. */
const COLUMN_CLASS = 'grid grid-cols-1 gap-3';
const SELECT_CLASS =
  'min-h-9 rounded-md border border-border bg-card px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-ring';

export interface HandoffQueueProps {
  /** `null` until the first successful read of the current Branch scope. */
  queue: HandoffQueueModel | null;
  /** The last read failed: what is shown may be out of date (the alert above the queue carries the reason). */
  stale: boolean;
  /** When the list on screen was last read successfully. */
  loadedAt: Date | null;
  permissions: string[];
  /** The viewer's permissions allow no handoff action at all (read-only). */
  readOnly: boolean;
  /** The workspace was opened with an `?order=` that is not a valid id. */
  invalidOrderLink: boolean;
  /** Orders whose shown status is known to be uncertain (a conflict or an unconfirmed write). */
  uncertainIds: ReadonlySet<string>;
  layout: 'grid' | 'column';
  selectedOrderId: string | null;
  branches: AuthContextBranch[];
  branchId: string;
  onBranchChange: (branchId: string) => void;
  onOpen: (order: OrderListItem, trigger: HTMLButtonElement) => void;
}

/**
 * Phase 4.2: the Handoff queue. READY orders first, OUT_FOR_DELIVERY in its own
 * group; each group is oldest-placed first (see `compareHandoffOrders`). Cards
 * are read-only: the only control opens the existing Order detail, where the
 * existing guarded transition is the one and only way to change a status.
 *
 * The time on a card is ORDER AGE (since `createdAt`). The Backend does not
 * record when an order became READY, so nothing here is a "waiting since ready"
 * time, and no late / overdue state is derived from it.
 */
export function HandoffQueue({
  queue,
  stale,
  loadedAt,
  permissions,
  readOnly,
  invalidOrderLink,
  uncertainIds,
  layout,
  selectedOrderId,
  branches,
  branchId,
  onBranchChange,
  onOpen,
}: HandoffQueueProps) {
  const { t, locale, formatTime } = useStaffI18n();

  return (
    <section
      aria-label={t('orders.handoff.label')}
      data-testid="handoff-queue"
      className="flex min-w-0 flex-col gap-4"
    >
      {invalidOrderLink ? <Alert variant="warning">{t('orders.handoff.invalidOrder')}</Alert> : null}
      {readOnly ? <Alert variant="info">{t('orders.handoff.readOnly')}</Alert> : null}

      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          {queue ? (
            <p
              data-testid="handoff-summary"
              data-stale={stale ? 'true' : undefined}
              className="text-sm font-medium text-foreground"
            >
              {t('orders.handoff.summary', { ready: queue.readyCount, out: queue.outForDeliveryCount })}
              {stale && loadedAt ? (
                <span className="ms-2 font-normal text-warning">
                  {t('orders.handoff.summaryStale', { time: formatTime(loadedAt) })}
                </span>
              ) : null}
            </p>
          ) : null}
          <p data-testid="handoff-age-note" className="text-xs text-muted-foreground">
            {t('orders.handoff.ageNote')}
          </p>
        </div>

        {branches.length > 1 ? (
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">
            <span>{t('orders.filter.branch')}</span>
            <select
              value={branchId}
              onChange={(event) => onBranchChange(event.target.value)}
              className={SELECT_CLASS}
            >
              <option value={ALL_BRANCHES}>{t('orders.filter.allBranches')}</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {localizedName(branch, locale)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {queue === null && !stale ? <LoadingState label={t('orders.loading')} /> : null}

      {queue !== null && queue.total === 0 ? (
        <Card className="flex flex-col items-center gap-2 py-12 text-center">
          <p className="text-sm font-semibold text-foreground">{t('orders.handoff.empty.title')}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t('orders.handoff.empty.hint')}</p>
        </Card>
      ) : null}

      {queue !== null && queue.total > 0
        ? queue.groups.map((group) => {
            const headingId = `orders-handoff-${group.status}`;
            return (
              <section
                key={group.status}
                aria-labelledby={headingId}
                data-testid={`handoff-group-${group.status}`}
                className="flex flex-col gap-3"
              >
                <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <span>{t(`orders.handoff.group.${group.status}` as const)}</span>
                  <span
                    data-testid={`handoff-count-${group.status}`}
                    className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                  >
                    {group.orders.length}
                  </span>
                </h2>
                {group.orders.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t(`orders.handoff.groupEmpty.${group.status}` as const)}
                  </p>
                ) : (
                  <ul role="list" className={layout === 'column' ? COLUMN_CLASS : GRID_CLASS}>
                    {group.orders.map((order) => (
                      <li key={order.id} className="min-w-0">
                        <HandoffCard
                          order={order}
                          permissions={permissions}
                          selected={order.id === selectedOrderId}
                          uncertain={uncertainIds.has(order.id)}
                          onOpen={(trigger) => onOpen(order, trigger)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })
        : null}
    </section>
  );
}

function HandoffCard({
  order,
  permissions,
  selected,
  uncertain,
  onOpen,
}: {
  order: OrderListItem;
  permissions: string[];
  selected: boolean;
  uncertain: boolean;
  onOpen: (trigger: HTMLButtonElement) => void;
}) {
  const { t, tp } = useStaffI18n();
  const identity = order.customer
    ? order.customer.name
    : t('orders.card.table', { number: order.table?.tableNumber ?? '—' });
  const placedAt = Date.parse(order.createdAt);
  const age = Number.isFinite(placedAt)
    ? t('orders.handoff.age', {
        age: formatElapsedAge(order.createdAt, {
          t,
          tMinutes: (count) => t('orders.time.minutes', { count }),
          tHoursMinutes: (hours, minutes) =>
            t('orders.time.hoursMinutes', { hours, minutes: String(minutes).padStart(2, '0') }),
        }),
      })
    : t('orders.handoff.ageUnknown');
  const nextStep = nextStepFor(order.status, order.type, permissions);

  return (
    <article
      data-testid="handoff-card"
      data-order-status={order.status}
      className={`flex flex-col gap-3 rounded-lg border border-s-4 border-border p-4 shadow-sm ${statusAccentClass(order.status)} ${
        selected ? 'outline-2 outline-offset-2 outline-primary' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusBadge status={order.status} type={order.type} />
        <OrderTypeBadge type={order.type} />
      </div>

      <div className="min-w-0">
        {/* Customer-entered text is isolated so a mixed Arabic/Latin name keeps its own direction; the phone always reads left-to-right. */}
        <h3 className="truncate text-start text-lg font-semibold text-foreground">
          {order.customer ? <bdi dir="auto">{identity}</bdi> : identity}
        </h3>
        {order.customer ? (
          <p className="truncate text-start text-sm text-muted-foreground">
            <bdi dir="ltr">{order.customer.phone}</bdi>
          </p>
        ) : null}
        <p className="mt-0.5 text-xs text-muted-foreground">
          {order.deliveryZoneName ? (
            <>
              <bdi dir="auto">{order.deliveryZoneName}</bdi> ·{' '}
            </>
          ) : null}
          <bdi dir="auto">{order.branch.name}</bdi>
        </p>
        <p data-testid="handoff-age" className="mt-0.5 text-xs font-medium text-muted-foreground">
          {age}
        </p>
        {uncertain ? (
          <p className="mt-1.5 text-sm font-medium text-warning">{t('orders.handoff.card.checking')}</p>
        ) : nextStep ? (
          <p
            className={`mt-1.5 text-sm ${
              nextStep.kind === 'action' ? 'font-medium text-foreground' : 'text-muted-foreground'
            }`}
          >
            {nextStep.kind === 'action'
              ? t('orders.card.nextStep', { action: t(nextStep.labelKey) })
              : t(nextStep.labelKey)}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between border-t border-border pt-3 text-sm">
        <span className="text-muted-foreground">{tp('common.items', order.itemCount)}</span>
        <span className="font-semibold text-foreground">
          <bdi dir="ltr">
            {order.totalAmount} {order.currencyCode}
          </bdi>
        </span>
      </div>

      <button
        type="button"
        onClick={(event) => onOpen(event.currentTarget)}
        data-order-id={order.id}
        aria-current={selected ? 'true' : undefined}
        className={`w-full rounded-md px-4 py-2 text-sm font-medium transition-colors ${
          selected
            ? 'border border-primary/40 bg-accent text-accent-foreground'
            : order.status === 'READY'
              ? 'bg-success text-success-foreground hover:bg-success/90'
              : 'border border-border bg-card text-foreground hover:bg-muted'
        }`}
      >
        {selected ? t('orders.card.viewing') : t('orders.card.view')}
      </button>
    </article>
  );
}
