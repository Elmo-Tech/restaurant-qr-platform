'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import { getGuestMenuSegment } from '../../../../../lib/guest-menu/api';
import { genericMenuUrl } from '../../../../../lib/public-menu/restaurant-subdomains';
import { Button } from '../../../../../components/ui/Button';
import { IconBan, IconCheckCircle, IconCopy } from './icons';
import { IconKitchen, IconTable } from '../../../../../components/staff/icons';
import type { QuickActionKey } from '../../../../../lib/dashboard/action-queue';

/**
 * At most four things a manager does all day, as one compact row of buttons
 * (visibly actions, not another set of cards): each does something on this
 * screen or is one click away, never a copy of the sidebar. The list comes from
 * `buildQuickActions` (permissions, entitlements and the destination's own
 * guard); an action the member cannot perform is simply not rendered. Pending
 * orders are not repeated here: the attention queue owns them.
 */
export function QuickActions({
  restaurantId,
  webOrigin,
  actions,
  onSoldOut,
}: {
  restaurantId: string;
  webOrigin: string;
  actions: { key: QuickActionKey; href: string | null }[];
  /** `null` when the member cannot manage the menu. */
  onSoldOut: (() => void) | null;
}) {
  const { t } = useStaffI18n();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'none' | 'error'>('idle');
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  async function copyLink() {
    let next: 'copied' | 'none' | 'error' = 'error';
    try {
      const code = await getGuestMenuSegment(restaurantId);
      if (!code) {
        next = 'none';
      } else {
        await navigator.clipboard.writeText(genericMenuUrl(webOrigin, code, process.env.NEXT_PUBLIC_RESTAURANT_BASE_DOMAIN));
        next = 'copied';
      }
    } catch {
      next = 'error';
    }
    setCopyState(next);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopyState('idle'), 2500);
  }

  if (actions.length === 0) return null;

  return (
    <section aria-labelledby="ops-actions-title" className="flex flex-wrap items-center gap-2">
      <h2 id="ops-actions-title" className="me-2 text-base font-semibold text-foreground">
        {t('ops.actions.title')}
      </h2>

      {actions.map((action) => {
        if (action.key === 'kitchen' && action.href) {
          return (
            <Button key="kitchen" asChild variant="secondary" className="h-auto min-h-11 max-w-full whitespace-normal px-4 py-2 text-start">
              <Link href={action.href}>
                <IconKitchen />
                {t('ops.actions.kitchen')}
              </Link>
            </Button>
          );
        }
        if (action.key === 'soldOut' && onSoldOut) {
          return (
            <Button key="soldOut" type="button" variant="secondary" className="h-auto min-h-11 max-w-full whitespace-normal px-4 py-2 text-start" onClick={onSoldOut}>
              <IconBan />
              {t('ops.actions.soldOut')}
            </Button>
          );
        }
        if (action.key === 'tables' && action.href) {
          return (
            <Button key="tables" asChild variant="secondary" className="h-auto min-h-11 max-w-full whitespace-normal px-4 py-2 text-start">
              <Link href={action.href}>
                <IconTable />
                {t('ops.actions.tables')}
              </Link>
            </Button>
          );
        }
        if (action.key === 'copyLink') {
          return (
            <Button key="copyLink" type="button" variant="secondary" className="h-auto min-h-11 max-w-full whitespace-normal px-4 py-2 text-start" onClick={() => void copyLink()}>
              {copyState === 'copied' ? <IconCheckCircle /> : <IconCopy />}
              <span role="status" aria-live="polite">
                {copyState === 'copied'
                  ? t('ops.actions.copied')
                  : copyState === 'none'
                    ? t('guestMenu.noQr')
                    : copyState === 'error'
                      ? t('guestMenu.loadError')
                      : t('ops.actions.copyLink')}
              </span>
            </Button>
          );
        }
        return null;
      })}
    </section>
  );
}
