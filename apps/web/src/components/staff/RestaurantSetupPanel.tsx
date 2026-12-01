'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api/errors';
import { createSetupSource, type SetupSourceState } from '../../lib/staff/setup-d1-source';
import { useStaffI18n } from '../../lib/i18n/client';
import {
  completeSetup, enrollSetup, getSetupStatus,
  reviewSetupStep, setSetupVisibility,
  type LiveSetupStatus, type SetupReviewAction,
} from '../../lib/staff/restaurant-setup-api';
import { summarizeSetupSteps, type SetupStepKey } from '../../lib/staff/restaurant-setup';
import { describeError, isUnauthenticatedError, redirectToLogin } from '../../lib/menu/error-message';
import { Alert } from '../ui/Alert';
import { RestaurantSetupChecklistCard } from './RestaurantSetupChecklistCard';

type Mode = 'dashboard' | 'page' | 'settings';
const GUIDE_ROLES = new Set(['OWNER', 'MANAGER']);

type Props = {
  restaurantId: string;
  mode: Mode;
  memberRole: string;
  fullRestaurantScope: boolean;
  onDashboardVisibilityChange?: (visible: boolean) => void;
};

export function RestaurantSetupPanel(props: Props) {
  // Reset all local state before rendering a different authorization scope.
  return <ScopedSetupPanel key={JSON.stringify([props.restaurantId, props.memberRole, props.fullRestaurantScope])} {...props} />;
}

function ScopedSetupPanel({ restaurantId, mode, memberRole, fullRestaurantScope, onDashboardVisibilityChange }: Props) {
  const { t, formatDateTime, locale } = useStaffI18n();
  const [source, setSource] = useState<SetupSourceState<LiveSetupStatus>>({ status: 'loading' });
  const [reading, setReading] = useState(false);
  const [mutationDenied, setMutationDenied] = useState(false);
  const reader = useRef<ReturnType<typeof createSetupSource<LiveSetupStatus>> | null>(null);
  const status = 'data' in source ? source.data : null;
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const allowed = GUIDE_ROLES.has(memberRole) && fullRestaurantScope;
  const href = '/staff/restaurants/' + encodeURIComponent(restaurantId) + '/setup';
  const dashboardHref = '/staff/restaurants/' + encodeURIComponent(restaurantId);

  const reload = useCallback(() => { void reader.current?.refresh(); }, []);

  useEffect(() => {
    if (!allowed) return;
    const current = createSetupSource<LiveSetupStatus>({
      load: (signal) => getSetupStatus(restaurantId, { signal }),
      publish: (next, active, denied) => {
        setSource(next);
        setReading(active);
        setMutationDenied(denied);
        if (!active && !denied && next.status === 'success') setProblem(null);
      },
      isDenied: (error) => isUnauthenticatedError(error) || (error instanceof ApiError && [403, 404].includes(error.status)),
      onError: (error) => { if (isUnauthenticatedError(error)) redirectToLogin(); },
    });
    reader.current = current;
    queueMicrotask(() => void current.refresh());
    const onFocus = () => { void current.refresh(); };
    const onVisible = () => { if (document.visibilityState === 'visible') void current.refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      current.dispose();
      if (reader.current === current) reader.current = null;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [allowed, restaurantId]);

  useEffect(() => {
    if (mode !== 'dashboard') return;
    onDashboardVisibilityChange?.(Boolean(source.status === 'success' && !mutationDenied && status?.enrolled && !status.hidden && !status.completed));
  }, [mode, onDashboardVisibilityChange, source.status, status, mutationDenied]);

  const perform = useCallback(async (action: () => Promise<LiveSetupStatus>) => {
    const current = reader.current;
    if (busy || !current) return;
    const authorization = current.beginMutation();
    if (authorization === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await action();
      if (!current.isActive()) return;
      if (current.confirm(result, authorization)) setConfirming(false);
    } catch (e) {
      if (!current.isActive()) return;
      const accepted = current.failMutation(e, authorization);
      if (isUnauthenticatedError(e)) { redirectToLogin(); return; }
      if (accepted) setProblem(describeError(e));
    } finally {
      if (current.isActive()) setBusy(false);
    }
  }, [busy]);

  if (!allowed) return mode === 'page' ? <Alert variant="error">{t('setup.live.noPermission')}</Alert> : null;
  if (source.status === 'loading') return mode === 'dashboard' || mode === 'settings'
    ? null : <p role="status" className="rounded-xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">{t('setup.live.loading')}</p>;
  const deniedNotice = mutationDenied ? <Alert variant="error">{problem ?? t('setup.live.noPermission')}</Alert> : null;
  if (!status) return mode === 'settings' ? null : mutationDenied ? deniedNotice : (
    <Alert variant="error">{t('setup.live.error')}{' '}
      <button type="button" disabled={reading} className="font-semibold underline disabled:opacity-60" onClick={reload}>{t('setup.live.retry')}</button>
    </Alert>
  );
  const staleNotice = source.status === 'stale' ? (
    <Alert variant="error">
      {locale === 'ar' ? 'قد تكون معلومات إعداد المطعم غير محدّثة. آخر تحديث ناجح: ' : 'Restaurant setup may be out of date. Last successful update: '}
      <span dir="auto">{formatDateTime(new Date(source.lastSuccess))}</span>.{' '}
      <button type="button" disabled={reading} className="font-semibold underline disabled:opacity-60" onClick={reload}>{t('setup.live.retry')}</button>
    </Alert>
  ) : null;

  // The dashboard is operational first: no unsolicited checklist on legacy,
  // completed or personally hidden restaurants.
  if (mode === 'dashboard') {
    // Do not present an old progress count as the current operational state.
    if (source.status === 'stale') return <>{deniedNotice}{staleNotice}</>;
    if (!status.enrolled || status.completed || status.hidden) return deniedNotice;
    const summary = summarizeSetupSteps(status.steps);
    const next = summary.nextAction;
    return (
      <>
      {deniedNotice}
      <section aria-label={t('setup.title')}
        className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card px-4 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#fff0df] text-[#ac5807]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-6"
              strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="4" width="16" height="16" rx="4" /><path d="m8 12 2.5 2.5L16 9" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-foreground">{t('setup.title')}</h2>
              <span className="text-xs font-semibold text-muted-foreground" dir="auto">
                {summary.percentage === null ? t('setup.progress.unknown')
                  : t('setup.progress.count', { done: summary.done, total: summary.total })}
              </span>
            </div>
            {summary.percentage !== null ? (
              <div role="progressbar" aria-label={t('setup.progress.label')} aria-valuemin={0}
                aria-valuemax={100} aria-valuenow={summary.percentage}
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-[#c86b13] transition-[width] motion-reduce:transition-none"
                  style={{ width: summary.percentage + '%' }} />
              </div>
            ) : null}
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              {next ? t('setup.live.dashboardLabel') + ': ' + t(
                ('setup.step.' + next.key.toLowerCase() + '.title') as Parameters<typeof t>[0],
              ) : t('setup.live.dashboardDetail')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link href={href}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            {t('setup.live.dashboardCta')}
          </Link>
          <button type="button" disabled={busy || mutationDenied} onClick={() => void perform(() => setSetupVisibility(restaurantId, true))}
            aria-label={t('setup.action.hide')} title={t('setup.action.hide')}
            className="inline-flex size-11 items-center justify-center rounded-xl border border-border text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" stroke="currentColor" fill="none"
              strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
      </section>
      </>
    );
  }

  if (mode === 'settings') {
    return (
      <>
      {deniedNotice}
      {staleNotice}
      <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-foreground">{t('setup.title')}</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {status.completed ? t('setup.live.completed')
              : !status.enrolled ? t('setup.live.notEnrolled')
                : status.hidden ? t('setup.live.hidden') : t('setup.live.dashboardDetail')}
          </p>
        </div>
        <Link href={href}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-bold text-primary hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-primary">
          {t(status.enrolled ? 'setup.live.open' : 'setup.live.start')}
        </Link>
      </section>
      </>
    );
  }

  if (!status.enrolled) return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      {deniedNotice}
      {staleNotice}
      <h2 className="text-lg font-bold text-foreground">{t('setup.title')}</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('setup.live.notEnrolled')}</p>
      {status.owner ? (
        <button type="button" disabled={busy || mutationDenied}
          onClick={() => void perform(() => enrollSetup(restaurantId))}
          className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">
          {t(busy ? 'setup.live.saving' : 'setup.live.start')}
        </button>
      ) : <p className="mt-3 text-sm text-muted-foreground">{t('setup.live.ownerOnly')}</p>}
      {problem && !mutationDenied ? <Alert variant="error">{problem}</Alert> : null}
    </div>
  );

  if (status.hidden) return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      {deniedNotice}
      {staleNotice}
      <p className="text-sm text-muted-foreground">{t('setup.live.hidden')}</p>
      <button type="button" disabled={busy || mutationDenied}
        onClick={() => void perform(() => setSetupVisibility(restaurantId, false))}
        className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">
        {t('setup.live.reopen')}
      </button>
      {problem && !mutationDenied ? <Alert variant="error">{problem}</Alert> : null}
    </div>
  );

  if (status.completed) return (
    <div className="rounded-2xl border border-success/30 bg-card p-5 shadow-sm">
      {deniedNotice}
      {staleNotice}
      <p role="status" className="text-base font-semibold text-success">{t('setup.live.completed')}</p>
      <Link href={dashboardHref} className="mt-4 inline-flex min-h-11 items-center text-sm font-bold text-primary underline underline-offset-4">
        {t('setup.live.back')}
      </Link>
    </div>
  );

  const summary = summarizeSetupSteps(status.steps);
  const review = (step: SetupStepKey) => {
    if (!status.canReview) return;
    if (step !== 'LANGUAGES' && step !== 'ORDERING' && step !== 'PREVIEW') return;
    void perform(() => reviewSetupStep(restaurantId, step as SetupReviewAction));
  };

  return (
    <div className="flex flex-col gap-4">
      {deniedNotice}
      {staleNotice}
      {problem && !mutationDenied ? <Alert variant="error">{problem}</Alert> : null}
      <div className="flex justify-end">
        <button type="button" disabled={busy || reading} onClick={() => void reload()}
          className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60">
          {t('setup.live.refresh')}
        </button>
      </div>
      <RestaurantSetupChecklistCard
        steps={status.steps}
        restaurantId={restaurantId}
        busy={busy || mutationDenied}
        onHide={() => void perform(() => setSetupVisibility(restaurantId, true))}
        onReview={status.canReview ? review : undefined}
        onSkipBranding={status.owner ? () => void perform(() => reviewSetupStep(restaurantId, 'BRANDING_SKIP')) : undefined}
      />
      {summary.readyForOwnerReview && status.owner ? (
        <div className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h3 className="text-base font-bold text-foreground">{t('setup.live.confirmOwner')}</h3>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{t('setup.live.afterReview')}</p>
          {confirming ? (
            <div className="mt-3 flex flex-col gap-3">
              <p className="text-sm text-foreground">{t('setup.live.confirmQuestion')}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy || mutationDenied}
                  onClick={() => void perform(() => completeSetup(restaurantId))}
                  className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground disabled:opacity-60">
                  {t(busy ? 'setup.live.saving' : 'setup.live.save')}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirming(false)}
                  className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-medium text-foreground">
                  {t('setup.live.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" disabled={mutationDenied} onClick={() => setConfirming(true)}
              className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground focus-visible:outline-2 focus-visible:outline-primary">
              {t('setup.live.confirmOwner')}
            </button>
          )}
        </div>
      ) : summary.readyForOwnerReview ? (
        <p className="text-sm text-muted-foreground">{t('setup.live.ownerOnly')}</p>
      ) : null}
    </div>
  );
}
