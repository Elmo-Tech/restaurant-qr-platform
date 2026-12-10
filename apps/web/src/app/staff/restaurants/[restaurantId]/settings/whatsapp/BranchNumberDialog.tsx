'use client';

import { useState, type FormEvent } from 'react';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import * as branchesApi from '../../../../../../lib/branches/api';
import type { BranchItem } from '../../../../../../lib/branches/types';
import { ApiError, validationFieldCode } from '../../../../../../lib/api/errors';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../../lib/menu/error-message';
import { Alert } from '../../../../../../components/ui/Alert';
import { Button } from '../../../../../../components/ui/Button';
import { Dialog } from '../../../../../../components/ui/Dialog';
import { InternationalPhoneField } from '../../../../../../components/staff/InternationalPhoneField';
import {
  DEFAULT_PHONE_COUNTRY,
  normalizePhoneDraft,
  phoneDraftFromStored,
  type InternationalPhoneDraft,
} from '../../../../../../lib/contact/international-phone';
import { localizedName } from '../../../../../../lib/i18n/localized-name';
import { destinationChanges, digitsOf, nextEffectiveNumber } from '../../../../../../lib/whatsapp-management/model';

export type BranchNumberMode = 'edit' | 'reset';

/**
 * Set, replace or reset ONE Branch's WhatsApp number from the unified WhatsApp screen. It is the same contract as the
 * Branch form (DEC-078), not a new one: the partial `PATCH .../branches/:id`, the same validation (`normalizePhoneDraft`
 * here, the Backend again), the same exact current -> next pair confirmation (`confirmedWhatsappDestination`) and the
 * same fresh-pair handling of a `409 WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED`. Reset sends `whatsappNumber: null`.
 * The Backend stays the authority (all-branches scope, tenant, validation); the UI only avoids offering what it refuses.
 */
export function BranchNumberDialog({
  restaurantId,
  branch,
  mode,
  primaryNumber,
  onClose,
  onSaved,
}: {
  restaurantId: string;
  branch: BranchItem;
  mode: BranchNumberMode;
  /** The restaurant primary number as currently known to the page (the fallback an inheriting Branch uses). */
  primaryNumber: string | null;
  onClose: () => void;
  onSaved: (branch: BranchItem, message: 'saved' | 'resetDone') => void;
}) {
  const { t, locale } = useStaffI18n();
  const isReset = mode === 'reset';
  const [draft, setDraft] = useState<InternationalPhoneDraft>(() =>
    isReset ? { country: DEFAULT_PHONE_COUNTRY, national: '', edited: true } : phoneDraftFromStored(branch.whatsappNumber),
  );
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  /** The pair waiting for the explicit "Confirm and save"; after a Backend 409 it is the Backend's own pair. */
  const [pending, setPending] = useState<{ from: string | null; to: string | null; refreshed: boolean } | null>(null);

  const fallback = primaryNumber ?? branch.whatsappRouting.restaurantNumber;
  const checked = draft.edited ? normalizePhoneDraft(draft) : null;
  // What this Branch would route to if saved now (Branch number, else the restaurant number); undefined = still invalid.
  const draftOverride = isReset ? null : checked ? (checked.valid ? checked.value : undefined) : branch.whatsappNumber;
  const nextEffective = draftOverride === undefined ? undefined : nextEffectiveNumber(draftOverride, fallback);
  const distinctFromPrimary = Boolean(
    nextEffective && fallback !== null && digitsOf(nextEffective) !== digitsOf(fallback),
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setNotice(null);
    setFormError(null);

    if (!isReset && !draft.edited) {
      setNotice(t('waMgmt.branch.dialog.noChange'));
      return;
    }
    let nextOverride: string | null = null;
    if (!isReset) {
      const result = normalizePhoneDraft(draft);
      if (!result.valid) {
        setFieldError(t('contact.error.whatsapp'));
        return;
      }
      nextOverride = result.value ?? null;
    }
    setFieldError(null);

    const from = branch.whatsappRouting.effectiveNumber;
    const to = nextEffectiveNumber(nextOverride, fallback);
    // The stored override is unchanged and so is the destination: nothing to save.
    if (digitsOf(nextOverride) === digitsOf(branch.whatsappNumber) && !destinationChanges(from, to)) {
      setNotice(t('waMgmt.branch.dialog.noChange'));
      return;
    }

    // DEC-078: a changed (or cleared) effective destination is saved only after a second, explicit action that names
    // the exact current -> next pair. While a pair is pending the next submit confirms exactly that pair.
    let confirmed: { currentNumber: string | null; nextNumber: string | null } | undefined;
    if (pending) {
      confirmed = { currentNumber: pending.from, nextNumber: pending.to };
    } else if (destinationChanges(from, to)) {
      setPending({ from, to, refreshed: false });
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await branchesApi.updateBranchWhatsapp(restaurantId, branch.id, {
        whatsappNumber: nextOverride,
        ...(confirmed ? { confirmedWhatsappDestination: confirmed } : {}),
      });
      onSaved(saved, isReset ? 'resetDone' : 'saved');
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      if (validationFieldCode(error, 'whatsappNumber') === 'INVALID_PHONE') {
        setFieldError(t('contact.error.whatsapp'));
      } else if (error instanceof ApiError && error.code === 'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED') {
        // The Backend saw a change the form did not (edited elsewhere meanwhile): confirm its fresh pair instead.
        const details = (error.details ?? {}) as { currentNumber?: unknown; nextNumber?: unknown };
        setPending({
          from: typeof details.currentNumber === 'string' ? details.currentNumber : null,
          to: typeof details.nextNumber === 'string' ? details.nextNumber : null,
          refreshed: true,
        });
      } else if (error instanceof ApiError && error.status === 403) {
        setFormError(t('waMgmt.branch.dialog.forbidden'));
      } else {
        setFormError(describeError(error));
      }
      setIsSubmitting(false);
    }
  }

  const title = t('waMgmt.branch.dialog.title', { name: localizedName(branch, locale) });
  return (
    <Dialog
      open
      title={title}
      isSubmitting={isSubmitting}
      submitLabel={
        isSubmitting
          ? t('common.saving')
          : pending
            ? t('branches.form.whatsappConfirmSubmit')
            : isReset
              ? t('waMgmt.branch.reset')
              : t('waMgmt.branch.dialog.save')
      }
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4" data-testid="wa-branch-dialog">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        {notice ? <Alert variant="info">{notice}</Alert> : null}

        {isReset ? (
          <p className="text-sm leading-6 text-foreground">
            {t('waMgmt.branch.reset')}:{' '}
            {fallback ? <bdi dir="ltr" className="font-semibold">{fallback}</bdi> : t('waMgmt.primary.none')}
          </p>
        ) : (
          <>
            <InternationalPhoneField
              id="wa-branch-number"
              label={t('waMgmt.branch.dialog.label')}
              value={draft}
              onChange={(next) => {
                setDraft(next);
                setFieldError(null);
                setNotice(null);
                setPending(null);
              }}
              error={fieldError ?? undefined}
              disabled={isSubmitting}
            />
            <p className="text-xs leading-5 text-muted-foreground">{t('branches.form.whatsappHint')}</p>
            {branch.whatsappNumber !== null || (draft.edited && draft.national.trim() !== '') ? (
              <div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => {
                    setDraft({ country: DEFAULT_PHONE_COUNTRY, national: '', edited: true });
                    setFieldError(null);
                    setNotice(null);
                    setPending(null);
                  }}
                >
                  {t('branches.form.whatsappReset')}
                </Button>
              </div>
            ) : null}
          </>
        )}

        {nextEffective !== undefined ? (
          <p className="text-sm text-foreground" role="status" data-testid="wa-branch-effective">
            {t('branches.form.whatsappEffective')}{' '}
            {nextEffective ? (
              <bdi dir="ltr" className="font-semibold">{nextEffective}</bdi>
            ) : (
              <span className="font-semibold">{t('branches.form.whatsappRestaurantNone')}</span>
            )}
          </p>
        ) : null}
        {nextEffective === null && isReset ? (
          <Alert variant="warning">{t('waMgmt.branch.dialog.noPrimary')}</Alert>
        ) : null}
        {distinctFromPrimary ? (
          <p className="text-xs leading-5 text-muted-foreground" data-testid="wa-branch-routing-only">
            {t('waMgmt.branch.dialog.routingOnly')}
          </p>
        ) : null}

        {pending ? (
          <Alert variant="warning">
            <div data-testid="wa-branch-confirm" className="flex flex-col gap-1">
              <p className="font-semibold">{t('branches.form.whatsappConfirmTitle')}</p>
              {pending.refreshed ? <p>{t('branches.form.whatsappConfirmChanged')}</p> : null}
              <p>
                {t('branches.form.whatsappConfirmBody', {
                  from: pending.from ?? t('branches.whatsapp.none'),
                  to: pending.to ?? t('branches.whatsapp.none'),
                })}
              </p>
            </div>
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}
