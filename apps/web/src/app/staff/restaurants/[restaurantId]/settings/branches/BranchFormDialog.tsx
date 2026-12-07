'use client';

import { useRef, useState, type FormEvent } from 'react';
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
import { FormField } from '../../../../../../components/ui/FormField';
import { Input } from '../../../../../../components/ui/Input';
import { LocalizedNameFields } from '../../../../../../components/staff/LocalizedNameFields';
import { InternationalPhoneField } from '../../../../../../components/staff/InternationalPhoneField';
import {
  DEFAULT_PHONE_COUNTRY,
  normalizePhoneDraft,
  phoneDraftFromStored,
  type InternationalPhoneDraft,
} from '../../../../../../lib/contact/international-phone';
import { initialNameValues, toNamePayload } from '../../../../../../lib/i18n/localized-name';
import { useActiveLocales } from '../../../../../../lib/settings/use-active-locales';

export interface BranchFormDialogProps {
  restaurantId: string;
  /** The Restaurant default locale: its name is the required one. */
  defaultLocale: string;
  /** `'create'` for a new Branch, the Branch itself to edit, or `null` when the dialog is closed. */
  target: 'create' | BranchItem | null;
  /** The browser's own IANA zone, offered as the default for a new Branch. */
  defaultTimezone: string;
  /** The Restaurant's own WhatsApp number (the fallback); `undefined` while it is not known yet. */
  restaurantWhatsappNumber?: string | null;
  /** DEC-078: `branches.manage` AND all-branches scope. Others see the effective number read-only. UX only. */
  canEditWhatsapp: boolean;
  onClose: () => void;
  onSaved: (branch: BranchItem, mode: 'create' | 'edit') => void;
}

/** Digits only, to compare two WhatsApp numbers whatever their formatting (null = no number). */
function digitsOf(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export function BranchFormDialog(props: BranchFormDialogProps) {
  const { target, ...rest } = props;
  if (!target) return null;
  return <BranchForm key={target === 'create' ? 'create' : target.id} target={target} {...rest} />;
}

function BranchForm({
  restaurantId,
  defaultLocale,
  target,
  defaultTimezone,
  restaurantWhatsappNumber,
  canEditWhatsapp,
  onClose,
  onSaved,
}: Omit<BranchFormDialogProps, 'target'> & { target: 'create' | BranchItem }) {
  const { t } = useStaffI18n();
  const nameRef = useRef<HTMLInputElement>(null);
  const isCreate = target === 'create';
  const activeLocales = useActiveLocales(restaurantId, defaultLocale);
  const [names, setNames] = useState<Record<string, string>>(() =>
    initialNameValues(isCreate ? null : target, defaultLocale),
  );
  const [timezone, setTimezone] = useState(isCreate ? defaultTimezone : target.timezone);
  const [phone, setPhone] = useState(isCreate ? '' : (target.phone ?? ''));
  const [address, setAddress] = useState(isCreate ? '' : (target.address ?? ''));
  const [whatsapp, setWhatsapp] = useState<InternationalPhoneDraft>(() =>
    phoneDraftFromStored(isCreate ? null : target.whatsappNumber),
  );
  const [whatsappError, setWhatsappError] = useState<string | null>(null);
  /**
   * The destination pair waiting for the explicit "Confirm and save" (DEC-078); null = nothing pending. After a
   * Backend 409 it holds the Backend's AUTHORITATIVE pair (`refreshed`), never the form's original snapshot.
   */
  const [pendingConfirm, setPendingConfirm] = useState<{
    from: string | null;
    to: string | null;
    refreshed: boolean;
  } | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmitting) return;

    const namePayload = toNamePayload(names, defaultLocale, activeLocales);
    const values = {
      ...namePayload,
      timezone: timezone.trim(),
      phone: phone.trim(),
      address: address.trim(),
    };
    // Only a number the staff member actually edited is sent: an untouched (possibly legacy) value is never
    // rewritten, and clearing the field (or the reset button) sends `null` so the Branch falls back.
    let whatsappNumber: string | null | undefined;
    let nextWhatsappError: string | null = null;
    if (canEditWhatsapp && whatsapp.edited) {
      const checked = normalizePhoneDraft(whatsapp);
      if (checked.valid) whatsappNumber = checked.value;
      else nextWhatsappError = t('contact.error.whatsapp');
    }
    setWhatsappError(nextWhatsappError);
    const nextNameError = values.name ? null : t('branches.form.error.nameRequired');
    const nextTimezoneError = values.timezone ? null : t('branches.form.error.timezoneRequired');
    setNameError(nextNameError);
    setTimezoneError(nextTimezoneError);
    setFormError(null);
    if (nextNameError || nextTimezoneError || nextWhatsappError) return;

    // DEC-078: a changed or cleared effective destination is saved only after a second, explicit action, and
    // the confirmation names the exact current -> next pair that was shown. Comparing effective numbers (not
    // the typed field) means re-typing the same number, or typing the Restaurant number into a Branch that
    // already uses it, never asks. While a pair is pending (set by this form's own check OR by a Backend
    // 409), the next submit confirms exactly that pair -- the form's possibly stale snapshot is never used
    // to decide it, so a 409 can never loop; if the Backend sees a different pair it answers 409 again and
    // the user confirms the fresh pair.
    let confirmedPair: { currentNumber: string | null; nextNumber: string | null } | undefined;
    if (whatsappNumber !== undefined) {
      if (pendingConfirm) {
        confirmedPair = { currentNumber: pendingConfirm.from, nextNumber: pendingConfirm.to };
      } else {
        const from = isCreate ? (restaurantWhatsappNumber ?? null) : target.whatsappRouting.effectiveNumber;
        const fallback = restaurantWhatsappNumber ?? (isCreate ? null : target.whatsappRouting.restaurantNumber);
        const to = whatsappNumber ?? fallback;
        if (digitsOf(from) !== digitsOf(to)) {
          setPendingConfirm({ from, to, refreshed: false });
          return;
        }
      }
    }

    setIsSubmitting(true);
    try {
      const payload =
        whatsappNumber === undefined
          ? values
          : {
              ...values,
              whatsappNumber,
              ...(confirmedPair ? { confirmedWhatsappDestination: confirmedPair } : {}),
            };
      const saved = isCreate
        ? await branchesApi.createBranch(restaurantId, payload)
        : await branchesApi.updateBranch(restaurantId, target.id, payload);
      onSaved(saved, isCreate ? 'create' : 'edit');
    } catch (error) {
      if (isUnauthenticatedError(error)) {
        redirectToLogin();
        return;
      }
      if (validationFieldCode(error, 'timezone') === 'INVALID_TIMEZONE') {
        setTimezoneError(t('branches.form.error.timezoneInvalid'));
      } else if (validationFieldCode(error, 'whatsappNumber') === 'INVALID_PHONE') {
        setWhatsappError(t('contact.error.whatsapp'));
      } else if (error instanceof ApiError && error.code === 'WHATSAPP_DESTINATION_CONFIRMATION_REQUIRED') {
        // The Backend is the authority: it saw a change the form did not (e.g. edited elsewhere meanwhile).
        const details = (error.details ?? {}) as { currentNumber?: unknown; nextNumber?: unknown };
        setPendingConfirm({
          from: typeof details.currentNumber === 'string' ? details.currentNumber : null,
          to: typeof details.nextNumber === 'string' ? details.nextNumber : null,
          refreshed: true,
        });
      } else {
        setFormError(describeError(error));
      }
      setIsSubmitting(false);
    }
  }

  // What this Branch would route to if saved now, mirroring the Backend resolution (Branch number, else Restaurant).
  const storedOverride = isCreate ? null : target.whatsappNumber;
  const checkedWhatsapp = whatsapp.edited ? normalizePhoneDraft(whatsapp) : null;
  const draftOverride = checkedWhatsapp ? (checkedWhatsapp.valid ? checkedWhatsapp.value : undefined) : storedOverride;
  const restaurantNumber = restaurantWhatsappNumber ?? (isCreate ? undefined : target.whatsappRouting.restaurantNumber);
  const effective =
    draftOverride === undefined
      ? undefined
      : draftOverride !== null && draftOverride !== ''
        ? { number: draftOverride, branch: true }
        : restaurantNumber === undefined
          ? undefined
          : { number: restaurantNumber, branch: false };
  // Tracking follows the NUMBER, not where it was typed: only the Restaurant's own number can be tracked.
  const trackable = effective?.number != null && digitsOf(effective.number) === digitsOf(restaurantNumber ?? null);
  const sameAsRestaurant = Boolean(effective?.branch && trackable);
  const hasOverrideToReset = whatsapp.edited ? whatsapp.national.trim() !== '' : storedOverride !== null;

  return (
    <Dialog
      open
      title={isCreate ? t('branches.form.createTitle') : t('branches.form.editTitle')}
      subtitle={isCreate ? undefined : target.name}
      isSubmitting={isSubmitting}
      submitLabel={
        isSubmitting
          ? t('common.saving')
          : pendingConfirm
            ? t('branches.form.whatsappConfirmSubmit')
          : isCreate
            ? t('branches.form.createSubmit')
            : t('branches.form.editSubmit')
      }
      onSubmit={handleSubmit}
      onClose={onClose}
      initialFocusRef={nameRef}
    >
      <div className="flex flex-col gap-5">
        {formError ? <Alert variant="error">{formError}</Alert> : null}
        {isCreate ? <Alert variant="info">{t('branches.form.createNote')}</Alert> : null}

        <LocalizedNameFields
          idPrefix="branch-name"
          defaultLocale={defaultLocale}
          activeLocales={activeLocales}
          values={names}
          onChange={(locale, value) => setNames((prev) => ({ ...prev, [locale]: value }))}
          disabled={isSubmitting}
          defaultError={nameError ?? undefined}
          defaultInputRef={nameRef}
        />

        <FormField label={t('branches.form.timezone')} htmlFor="branch-timezone" error={timezoneError ?? undefined}>
          <Input
            id="branch-timezone"
            dir="ltr"
            value={timezone}
            disabled={isSubmitting}
            onChange={(event) => setTimezone(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">{t('branches.form.timezoneHint')}</p>
        </FormField>

        <FormField label={`${t('branches.form.phone')} (${t('common.optional')})`} htmlFor="branch-phone">
          <Input
            id="branch-phone"
            type="tel"
            dir="ltr"
            value={phone}
            disabled={isSubmitting}
            onChange={(event) => setPhone(event.target.value)}
          />
        </FormField>

        <div className="flex flex-col gap-2" data-testid="branch-whatsapp-field">
          {canEditWhatsapp ? (
            <>
              <InternationalPhoneField
                id="branch-whatsapp"
                label={`${t('branches.form.whatsapp')} (${t('common.optional')})`}
                value={whatsapp}
                onChange={(next) => {
                  setWhatsapp(next);
                  setWhatsappError(null);
                  setPendingConfirm(null);
                }}
                error={whatsappError ?? undefined}
                disabled={isSubmitting}
              />
              <p className="text-xs text-muted-foreground">{t('branches.form.whatsappHint')}</p>
              {hasOverrideToReset ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => {
                      setWhatsapp({ country: DEFAULT_PHONE_COUNTRY, national: '', edited: true });
                      setWhatsappError(null);
                      setPendingConfirm(null);
                    }}
                  >
                    {t('branches.form.whatsappReset')}
                  </Button>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <p className="text-sm font-medium text-foreground">{t('branches.form.whatsapp')}</p>
              <p className="text-xs text-muted-foreground" data-testid="branch-whatsapp-restricted">
                {t('branches.form.whatsappRestricted')}
              </p>
            </>
          )}
          {effective ? (
            <p className="text-sm text-foreground" role="status" data-testid="branch-whatsapp-effective">
              {t('branches.form.whatsappEffective')}{' '}
              {effective.number ? (
                <>
                  <bdi dir="ltr" className="font-semibold">{effective.number}</bdi>{' '}
                  <span className="text-muted-foreground">
                    (
                    {sameAsRestaurant
                      ? t('branches.whatsapp.sameAsRestaurant')
                      : effective.branch
                        ? t('branches.whatsapp.fromBranch')
                        : t('branches.whatsapp.fromRestaurant')}
                    )
                  </span>
                </>
              ) : (
                <span className="font-semibold">{t('branches.form.whatsappRestaurantNone')}</span>
              )}
            </p>
          ) : null}
          {effective?.number && !trackable ? (
            <p className="text-xs text-muted-foreground">{t('branches.whatsapp.untrackedHelp')}</p>
          ) : null}
          {pendingConfirm ? (
            <Alert variant="warning">
              <div data-testid="branch-whatsapp-confirm" className="flex flex-col gap-1">
                <p className="font-semibold">{t('branches.form.whatsappConfirmTitle')}</p>
                {pendingConfirm.refreshed ? <p>{t('branches.form.whatsappConfirmChanged')}</p> : null}
                <p>
                  {t('branches.form.whatsappConfirmBody', {
                    from: pendingConfirm.from ?? t('branches.whatsapp.none'),
                    to: pendingConfirm.to ?? t('branches.whatsapp.none'),
                  })}
                </p>
              </div>
            </Alert>
          ) : null}
        </div>

        <FormField label={`${t('branches.form.address')} (${t('common.optional')})`} htmlFor="branch-address">
          <Input
            id="branch-address"
            dir="auto"
            value={address}
            disabled={isSubmitting}
            onChange={(event) => setAddress(event.target.value)}
          />
        </FormField>
      </div>
    </Dialog>
  );
}
