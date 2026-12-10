'use client';

import { useState, type FormEvent } from 'react';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import * as settingsApi from '../../../../../../lib/settings/api';
import { ApiError } from '../../../../../../lib/api/errors';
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
import { digitsOf } from '../../../../../../lib/whatsapp-management/model';

/**
 * Set, replace or clear the restaurant's primary WhatsApp number from the unified WhatsApp screen. Same contract as
 * Settings -> Profile -> Contact: the existing `PATCH .../contact` with only `whatsapp`, validated by
 * `normalizePhoneDraft` and again by the Backend (`restaurant.manage` + all branches). The Backend has no
 * confirmation step for this number, so the screen asks for one itself before a change that moves every inheriting
 * Branch's orders, replaces a linked number or removes the number (which switches WhatsApp ordering off).
 */
export function PrimaryNumberDialog({
  restaurantId,
  current,
  inheritingBranches,
  linked,
  onClose,
  onSaved,
}: {
  restaurantId: string;
  /** The saved primary number (null = none). */
  current: string | null;
  /** How many Branches inherit it (they follow the change). */
  inheritingBranches: number;
  /** The primary connection is verified right now: the linked device belongs to the old number. */
  linked: boolean;
  onClose: () => void;
  onSaved: (next: string | null) => void;
}) {
  const { t, tp } = useStaffI18n();
  const [draft, setDraft] = useState<InternationalPhoneDraft>(() => phoneDraftFromStored(current));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ from: string | null; to: string | null } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;
    setNotice(null);
    setFormError(null);
    if (!draft.edited) {
      setNotice(t('waMgmt.primary.dialog.noChange'));
      return;
    }
    const result = normalizePhoneDraft(draft);
    if (!result.valid) {
      setFieldError(t('contact.error.whatsapp'));
      return;
    }
    setFieldError(null);
    const next = result.value ?? null;
    if (digitsOf(next) === digitsOf(current)) {
      setNotice(t('waMgmt.primary.dialog.noChange'));
      return;
    }
    // A second, explicit action for a change with consequences (inheriting Branches, the linked device, switching off).
    if (!confirming) {
      setConfirming({ from: current, to: next });
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await settingsApi.updateContact(restaurantId, { whatsapp: next });
      onSaved(saved.whatsapp ?? null);
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      const field = error instanceof ApiError ? (error.details as { field?: string } | undefined)?.field : undefined;
      if (field === 'whatsapp') setFieldError(t('contact.error.whatsapp'));
      else setFormError(describeError(error));
      setConfirming(null);
      setIsSubmitting(false);
    }
  }

  const clearing = confirming !== null && confirming.to === null;
  return (
    <Dialog
      open
      title={t('waMgmt.primary.dialog.title')}
      isSubmitting={isSubmitting}
      submitLabel={
        isSubmitting
          ? t('common.saving')
          : confirming
            ? t('waMgmt.primary.dialog.confirm')
            : t('waMgmt.primary.dialog.save')
      }
      submitVariant={clearing ? 'danger' : 'primary'}
      onSubmit={handleSubmit}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4" data-testid="wa-primary-dialog">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        {notice ? <Alert variant="info">{notice}</Alert> : null}
        <InternationalPhoneField
          id="wa-primary-number"
          label={t('waMgmt.primary.dialog.label')}
          value={draft}
          onChange={(next) => {
            setDraft(next);
            setFieldError(null);
            setNotice(null);
            setConfirming(null);
          }}
          error={fieldError ?? undefined}
          disabled={isSubmitting}
        />
        <p className="text-xs leading-5 text-muted-foreground">{t('waMgmt.primary.help')}</p>
        {current !== null ? (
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
                setConfirming(null);
              }}
            >
              {t('waMgmt.primary.dialog.clear')}
            </Button>
          </div>
        ) : null}

        {confirming ? (
          <Alert variant="warning">
            <div data-testid="wa-primary-confirm" className="flex flex-col gap-1.5">
              <p className="font-semibold">
                {confirming.to === null ? t('waMgmt.primary.dialog.clearTitle') : t('waMgmt.primary.dialog.confirmTitle')}
              </p>
              {confirming.to === null ? (
                <p>{t('waMgmt.primary.dialog.clearBody')}</p>
              ) : (
                <p>
                  {t('waMgmt.primary.dialog.fromTo', {
                    from: confirming.from ?? t('waMgmt.primary.none'),
                    to: confirming.to,
                  })}
                </p>
              )}
              {inheritingBranches > 0 ? <p>{tp('waMgmt.primary.dialog.followers', inheritingBranches)}</p> : null}
              {linked && confirming.from !== null ? <p>{t('waMgmt.primary.dialog.relink')}</p> : null}
            </div>
          </Alert>
        ) : null}
      </div>
    </Dialog>
  );
}
