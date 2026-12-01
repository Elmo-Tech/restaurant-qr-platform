'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../../../lib/api/errors';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import { getToday, type ConnectionView, type TodayView } from '../../../../../lib/whatsapp-tracking/api';
import { beginRead, failRead, finishRead, initialRead, sameUtcDay, type ReadState } from '../../../../../lib/whatsapp-tracking/d1-state';
import { getDashboardConnection, subscribeDashboardConnection } from '../../../../../lib/whatsapp-tracking/d1-get-connection';

type PanelState = { restaurantId: string; canReadConnection: boolean; connection: ReadState<ConnectionView>; today: ReadState<TodayView> };
const emptyPanel = (restaurantId: string, canReadConnection: boolean): PanelState => ({ restaurantId, canReadConnection, connection: initialRead(), today: initialRead() });
const timeoutMs = 10000;

export function WhatsappOrdersPanel({ restaurantId, canReadConnection }: { restaurantId: string; canReadConnection: boolean }) {
  const { locale } = useStaffI18n();
  const ar = locale.startsWith('ar');
  const [panel, setPanel] = useState<PanelState>(() => emptyPanel(restaurantId, canReadConnection));
  const refresh = useRef<() => void>(() => {});

  useEffect(() => {
    let live = true;
    let pairingPending = false;
    const controllers = new Set<AbortController>();

    function update(fn: (current: PanelState) => PanelState) {
      if (live) setPanel(current => live ? fn(current.restaurantId === restaurantId && current.canReadConnection === canReadConnection ? current : emptyPanel(restaurantId, canReadConnection)) : current);
    }

    function reader<K extends 'connection' | 'today'>(key: K) {
      let running = false;
      let queued = false;
      return async function run(queueIfRunning = false): Promise<void> {
        if (running) {
          queued ||= queueIfRunning;
          return;
        }
        running = true;
        queued = false;
        const startedAt = Date.now();
        update(current => ({ ...current, [key]: beginRead<ConnectionView | TodayView>(current[key], startedAt) }));
        const controller = new AbortController();
        controllers.add(controller);
        const request = key === 'connection'
          ? getDashboardConnection(restaurantId, controller.signal)
          : getToday(restaurantId, { signal: controller.signal });
        let settled = false;
        void request.then(() => { settled = true; }, () => { settled = true; });
        let timeout = 0;
        const deadline = new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => {
            controller.abort();
            reject(new Error('Read timed out'));
          }, timeoutMs);
        });
        try {
          const data = await Promise.race([request, deadline]);
          if (!live || (key === 'connection' && pairingPending)) return;
          if (controller.signal.aborted) throw new Error('Read timed out');
          if (key === 'today' && !sameUtcDay(startedAt, Date.now())) {
            queued = true;
            throw new Error('UTC day changed during read');
          }
          if (!data || (key === 'connection' && (!('state' in data) || !['CONNECTED', 'NOT_CONNECTED', 'NOT_CONFIGURED'].includes(data.state) || typeof data.connected !== 'boolean' || data.connected !== (data.state === 'CONNECTED'))) ||
              (key === 'today' && (!('count' in data) || !Number.isSafeInteger(data.count) || data.count < 0 || typeof data.total !== 'string' || !/^\d+\.\d{2}$/.test(data.total) || typeof data.currencyCode !== 'string' || !/^[A-Z]{3}$/.test(data.currencyCode)))) {
            throw new Error('Invalid or unavailable response');
          }
          update(current => ({ ...current, [key]: finishRead(data, Date.now()) }));
        } catch (error) {
          if (!live || (key === 'connection' && pairingPending)) return;
          const denied = error instanceof ApiError && [401, 403, 404].includes(error.status);
          update(current => ({ ...current, [key]: failRead<ConnectionView | TodayView>(current[key], Date.now(), denied) }));
        } finally {
          window.clearTimeout(timeout);
          const release = () => {
            controllers.delete(controller);
            running = false;
            if (live && queued && !(key === 'connection' && pairingPending)) {
              queued = false;
              void run();
            }
          };
          // A transport that ignores abort must not hold the UI loading or permit overlapping reads.
          if (!settled) void request.then(release, release);
          else release();
        }
      };
    }

    const connection = reader('connection');
    const today = reader('today');
    const unsubscribe = canReadConnection ? subscribeDashboardConnection(restaurantId, pending => {
      pairingPending = pending;
      if (pending) update(current => ({ ...current, connection: beginRead(current.connection, Date.now()) }));
      else void connection(true);
    }) : () => {};
    const load = (queueIfRunning = false) => { if (canReadConnection && !pairingPending) void connection(queueIfRunning); void today(queueIfRunning); };
    refresh.current = () => load(true);
    load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
    let rolloverTimer: number;
    const scheduleRollover = () => {
      const now = new Date();
      const nextUtcDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
      rolloverTimer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') load(true);
        scheduleRollover();
      }, nextUtcDay - now.getTime() + 50);
    };
    scheduleRollover();
    const onVisibility = () => { if (document.visibilityState === 'visible') load(true); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      live = false;
      refresh.current = () => {};
      window.clearInterval(timer);
      window.clearTimeout(rolloverTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubscribe();
      controllers.forEach(controller => controller.abort());
    };
  }, [restaurantId, canReadConnection]);

  // Never render data from a previous restaurant or permission scope before effect cleanup.
  const current = panel.restaurantId === restaurantId && panel.canReadConnection === canReadConnection ? panel : emptyPanel(restaurantId, canReadConnection);
  const { connection, today } = current;
  const todayIsCurrentDay = today.lastSuccess !== null && sameUtcDay(today.lastSuccess, today.observedAt);
  // Hidden only while nothing is known to be wrong: a known-not-configured connection with a recorded zero.
  // A metrics failure/denial, a non-zero count or a failed connection read must stay visible with its own state.
  if (canReadConnection && connection.status !== 'failure' && connection.value?.state === 'NOT_CONFIGURED'
    && today.status !== 'failure' && todayIsCurrentDay && today.value?.count === 0) return null;
  // An old empty result must not imply that no orders have arrived since the last successful read.
  const currentToday = today.value && todayIsCurrentDay && (today.status === 'success' || today.value.count > 0) ? today.value : null;
  const stamp = (time: number) => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const statusText = <T,>(source: ReadState<T>) => {
    if (source.status === 'loading') return source.value ? (ar ? 'جارٍ التحديث — البيانات السابقة' : 'Updating — previous data') : (ar ? 'جارٍ التحميل' : 'Loading');
    if (source.status === 'failure') return source.value ? (ar ? 'تعذر التحديث — البيانات السابقة' : 'Update failed — previous data') : (ar ? 'غير متاح' : 'Unavailable');
    return null;
  };

  return <section className="rounded-2xl border border-border bg-card p-5" aria-label={ar ? 'طلبات واتساب المستلمة' : 'Verified WhatsApp orders'}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">{ar ? 'طلبات واتساب المستلمة' : 'Verified WhatsApp orders'}</h2>
      {canReadConnection && <div className="text-xs text-muted-foreground" role="status">
        <span>{ar ? 'الاتصال: ' : 'Connection: '}{connection.value ? (connection.value.state === 'NOT_CONFIGURED' ? (ar ? 'غير مهيأ' : 'Not configured') : connection.value.connected ? (ar ? 'متصل' : 'Connected') : (ar ? 'غير متصل' : 'Not connected')) : (ar ? 'غير مؤكد' : 'Not verified')}</span>
        {statusText(connection) && <span> · {statusText(connection)}</span>}
        {connection.lastSuccess !== null && <span> · {ar ? 'آخر نجاح:' : 'Last successful:'} <bdi>{stamp(connection.lastSuccess)}</bdi></span>}
      </div>}
    </div>
    <div role="status" className="mt-3 text-sm text-muted-foreground">
      {statusText(today) && <p>{ar ? 'الإحصائيات: ' : 'Metrics: '}{statusText(today)}</p>}
      {today.lastSuccess !== null && <p className="text-xs">{ar ? 'آخر نجاح:' : 'Last successful:'} <bdi>{stamp(today.lastSuccess)}</bdi></p>}
      {today.value && !todayIsCurrentDay && <p>{ar ? 'بيانات اليوم السابق غير معروضة' : 'Previous UTC day data is not shown'}</p>}
    </div>
    {currentToday && <div className="mt-3 grid grid-cols-2 gap-3">
      <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{ar ? 'عدد الطلبات' : 'Received orders'}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{currentToday.count}</p></div>
      <div className="rounded-xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{ar ? 'إجمالي القيمة' : 'Order value'}</p><p className="mt-1 text-xl font-semibold tabular-nums"><bdi>{currentToday.total} <span className="text-xs">{currentToday.currencyCode}</span></bdi></p></div>
      {currentToday.count === 0 && <p className="col-span-2 text-xs text-muted-foreground">{ar ? 'لا توجد طلبات مستلمة اليوم' : 'No received orders today'}</p>}
    </div>}
    {((canReadConnection && connection.status === 'failure') || today.status === 'failure') && <button type="button" className="mt-3 rounded-lg border border-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2" onClick={() => refresh.current()}>{ar ? 'إعادة المحاولة' : 'Retry'}</button>}
    <p className="mt-2 text-xs text-muted-foreground">{ar ? 'اليوم بتوقيت UTC · الاستلام لا يعني تنفيذ الطلب' : 'UTC today · Received does not mean fulfilled'}</p>
  </section>;
}
