'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useStaffI18n } from '../../../../../../lib/i18n/client';
import * as branchesApi from '../../../../../../lib/branches/api';
import type { BranchItem } from '../../../../../../lib/branches/types';
import { validationFieldCode } from '../../../../../../lib/api/errors';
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
  onClose: () => void;
  onSaved: (branch: BranchItem, mode: 'create' | 'edit') => void;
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
    if (whatsapp.edited) {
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

    setIsSubmitting(true);
    try {
      const payload = whatsappNumber === undefined ? values : { ...values, whatsappNumber };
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
  const effective =
    draftOverride === undefined
      ? undefined
      : draftOverride !== null && draftOverride !== ''
        ? { number: draftOverride, branch: true }
        : restaurantWhatsappNumber === undefined
          ? undefined
          : { number: restaurantWhatsappNumber, branch: false };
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
          <InternationalPhoneField
            id="branch-whatsapp"
            label={`${t('branches.form.whatsapp')} (${t('common.optional')})`}
            value={whatsapp}
            onChange={(next) => {
              setWhatsapp(next);
              setWhatsappError(null);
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
                }}
              >
                {t('branches.form.whatsappReset')}
              </Button>
            </div>
          ) : null}
          {effective ? (
            <p className="text-sm text-foreground" role="status" data-testid="branch-whatsapp-effective">
              {t('branches.form.whatsappEffective')}{' '}
              {effective.number ? (
                <>
                  <bdi dir="ltr" className="font-semibold">{effective.number}</bdi>{' '}
                  <span className="text-muted-foreground">
                    ({effective.branch ? t('branches.whatsapp.fromBranch') : t('branches.whatsapp.fromRestaurant')})
                  </span>
                </>
              ) : (
                <span className="font-semibold">{t('branches.form.whatsappRestaurantNone')}</span>
              )}
            </p>
          ) : null}
          {effective?.branch ? (
            <p className="text-xs text-muted-foreground">{t('branches.whatsapp.untrackedHelp')}</p>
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
