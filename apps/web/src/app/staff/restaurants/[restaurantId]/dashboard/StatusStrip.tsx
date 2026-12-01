'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import type { GenericQr } from '../../../../../lib/qr/api';
import { Switch } from '../../../../../components/ui/Switch';
import { tileLayout } from '../../../../../lib/dashboard/layout';
import { IconBag, IconQr, IconTable, IconTruck } from '../../../../../components/staff/icons';

type OrderType = 'pickup' | 'delivery' | 'table';

const TILE = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 shadow-sm';

/** A status tile; with `href` the whole tile is the link (no cramped "Manage" text beside the label). */
function Tile({ children, href, className = '' }: { children: ReactNode; href?: string | null; className?: string }) {
  if (href) {
    return (
      <Link
        href={href}
        className={`${TILE} ${className} outline-none transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-ring`}
      >
        {children}
        <span aria-hidden="true" className="flex-shrink-0 text-muted-foreground rtl:rotate-180">
          →
        </span>
      </Link>
    );
  }
  return <div className={`${TILE} ${className}`}>{children}</div>;
}

function Medallion({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span
      className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg [&>svg]:h-5 [&>svg]:w-5 ${
        on ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground'
      }`}
    >
      {children}
    </span>
  );
}

/**
 * The first thing a restaurateur wants to know: am I taking orders right now?
 * Pickup and Delivery are switchable in place (with `restaurant.manage` and
 * full branch scope), the Restaurant QR shows its state, and the live table
 * count says how busy the floor is. Everything here is read from data the
 * Backend already returned; the switches call the same ordering-options
 * endpoint as Settings.
 */
export function StatusStrip({
  pickupEnabled,
  deliveryEnabled,
  tableOrderingEnabled,
  channels,
  canManage,
  busy,
  onToggle,
  qr,
  qrAvailability = 'loading',
  qrSettingsHref,
  openSessions,
  tableCount,
  tablesHref,
}: {
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  tableOrderingEnabled: boolean;
  /** What the package includes; a channel it does not include is not shown. */
  channels: { table: boolean; pickupDelivery: boolean };
  /** `restaurant.manage` with Restaurant-wide scope: the switches are live. */
  canManage: boolean;
  busy: OrderType | null;
  onToggle: (type: OrderType, next: boolean) => void;
  /** `undefined` when QR state is not known. */
  qr: GenericQr | null | undefined;
  /** Reason the QR state is unknown, used only while `qr` is undefined. */
  qrAvailability?: 'loading' | 'unauthorized' | 'failed';
  qrSettingsHref: string | null;
  /** `null` when this member cannot see sessions. */
  openSessions: number | null;
  tableCount: number | null;
  tablesHref: string | null;
}) {
  const { t } = useStaffI18n();
  const shown = [
    ...(channels.table ? [tableOrderingEnabled] : []),
    ...(channels.pickupDelivery ? [pickupEnabled, deliveryEnabled] : []),
  ];
  const enabledChannels = shown.filter(Boolean).length;
  const overall = shown.length === 0 ? 'unavailable' : enabledChannels === shown.length ? 'open' : enabledChannels > 0 ? 'partial' : 'paused';
  const overallTone =
    overall === 'unavailable'
      ? 'bg-muted text-muted-foreground'
      : overall === 'open'
      ? 'bg-success-soft text-success'
      : overall === 'partial'
        ? 'bg-warning-soft text-warning'
        : 'bg-destructive-soft text-destructive';
  const overallDot =
    overall === 'unavailable' ? 'bg-muted-foreground' : overall === 'open' ? 'bg-success' : overall === 'partial' ? 'bg-warning' : 'bg-destructive';

  const switches: { type: OrderType; enabled: boolean; label: string; icon: ReactNode }[] = [
    ...(channels.table
      ? [{ type: 'table' as const, enabled: tableOrderingEnabled, label: t('ops.status.tables'), icon: <IconTable /> }]
      : []),
    ...(channels.pickupDelivery
      ? [
          { type: 'pickup' as const, enabled: pickupEnabled, label: t('ops.status.pickup'), icon: <IconBag /> },
          { type: 'delivery' as const, enabled: deliveryEnabled, label: t('ops.status.delivery'), icon: <IconTruck /> },
        ]
      : []),
  ];

  const tiles = tileLayout(switches.length + 1 + (openSessions !== null ? 1 : 0));
  const qrState = qr === undefined ? qrAvailability : qr === null ? 'none' : qr.status === 'ACTIVE' ? 'active' : 'inactive';

  return (
    <section aria-label={t('ops.status.title')} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold text-foreground">{t('ops.status.title')}</h2>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold ${overallTone}`}
        >
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${overallDot}`} />
          {t(`ops.status.ordering.${overall}` as const)}
        </span>
      </div>

      <p className="text-sm text-muted-foreground">{t('ops.status.scope')}</p>
      <div className={tiles.grid}>
        {switches.map((entry, index) => (
          <Tile key={entry.type} className={tiles.span(index)}>
            <Medallion on={entry.enabled}>{entry.icon}</Medallion>
            <div className="min-w-0 flex-1 basis-24">
              <p className="truncate text-base font-semibold text-foreground">{entry.label}</p>
              <p
                className={`text-sm font-medium ${entry.enabled ? 'text-success' : 'text-muted-foreground'}`}
              >
                {entry.enabled ? t('ops.status.on') : t('ops.status.off')}
              </p>
            </div>
            <Switch
              checked={entry.enabled}
              label={entry.label}
              disabled={!canManage || busy !== null}
              onCheckedChange={(next) => onToggle(entry.type, next)}
            />
          </Tile>
        ))}

        <Tile href={qrSettingsHref} className={tiles.span(switches.length)}>
          <Medallion on={qrState === 'active'}>
            <IconQr />
          </Medallion>
          <div className="min-w-0 flex-1 basis-24">
            <p className="truncate text-base font-semibold text-foreground">{t('ops.status.qr')}</p>
            <p
              className={`text-sm font-medium ${
                qrState === 'active'
                  ? 'text-success'
                  : qrState === 'inactive' || qrState === 'none' || qrState === 'failed'
                    ? 'text-warning'
                    : 'text-muted-foreground'
              }`}
            >
              {t(`ops.status.qr.${qrState}` as const)}
            </p>
          </div>
        </Tile>

        {openSessions !== null ? (
          <Tile href={tablesHref} className={tiles.span(switches.length + 1)}>
            <Medallion on={openSessions > 0}>
              <IconTable />
            </Medallion>
            <div className="min-w-0 flex-1 basis-24">
              <p className="truncate text-base font-semibold text-foreground">
                {t('ops.status.sessions')}
              </p>
              <p className="text-sm text-muted-foreground">
                <span className="text-lg font-bold text-foreground">{openSessions}</span>
                {tableCount !== null ? (
                  <>
                    {' '}
                    {t('ops.status.sessionsOf', { total: tableCount })}
                  </>
                ) : null}
              </p>
            </div>
          </Tile>
        ) : null}
      </div>

      {!canManage ? (
        <p className="text-sm text-muted-foreground">{t('ops.status.viewOnly')}</p>
      ) : null}
    </section>
  );
}
