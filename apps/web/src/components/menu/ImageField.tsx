'use client';

import { useRef, useState } from 'react';
import type { ImageSuggestionsState } from '../../lib/menu/use-image-suggestions';
import { resolveAssetUrl } from '../../lib/media/asset-url';
import { useStaffI18n } from '../../lib/i18n/client';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { FoodImagePicker } from './FoodImagePicker';
import { IconImage } from '../staff/icons';

export interface ImageFieldProps {
  idPrefix: string;
  /** Absolute, browser-loadable URL -- either a persisted asset (via `resolveAssetUrl`) or a local object-URL preview of a not-yet-uploaded selection. `null` renders the placeholder. */
  imageUrl: string | null;
  onSelectFile: (file: File) => void;
  /** Omit entirely to hide the Remove control (e.g. nothing selected/persisted yet). */
  onRemove?: () => void;
  isBusy: boolean;
  error: string | null;
  selectLabel: string;
  removeLabel?: string;
  helperText: string;
  /** `wide` shows a banner-shaped preview (cover images); `square` is the default thumbnail. */
  previewShape?: 'square' | 'wide';
  suggestions?: ImageSuggestionsState;
  hasSavedImage?: boolean;
}

/**
 * One shared image upload/preview/replace/remove control (FT-2, Section
 * 13/18/20), used identically by the Product Editor's Image section and the
 * Category Create/Edit dialog -- never a raw asset-path text field. Purely
 * presentational: the caller owns what "select" and "remove" actually do
 * (store a pending local file before an entity exists, or call the
 * dedicated upload/remove endpoint once it does), so this component has no
 * idea whether it's in Create or Edit mode.
 */
export function ImageField({
  idPrefix,
  imageUrl,
  onSelectFile,
  onRemove,
  isBusy,
  error,
  selectLabel,
  removeLabel,
  helperText,
  previewShape = 'square',
  suggestions,
  hasSavedImage = false,
}: ImageFieldProps) {
  const { t } = useStaffI18n();
  const [pickerOpen, setPickerOpen] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const previewClass =
    previewShape === 'wide' ? 'h-24 w-full max-w-[16rem] sm:h-28' : 'h-20 w-20';

  return (
    <div className="flex flex-col gap-3">
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-wrap items-center gap-4">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a Staff-uploaded asset from a runtime-configured API origin, not a Next.js-optimizable static/local image.
          <img
            src={imageUrl}
            alt=""
            className={`${previewClass} flex-shrink-0 rounded-lg border border-border object-cover`}
          />
        ) : (
          <span
            className={`flex ${previewClass} flex-shrink-0 items-center justify-center rounded-lg border border-dashed border-border text-muted-foreground`}
          >
            <IconImage className="h-6 w-6" />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            {suggestions ? (
              <Button type="button" variant="secondary" className="px-3 py-1.5 text-xs"
                disabled={isBusy || suggestions.busy || !suggestions.canSuggest}
                onClick={() => setPickerOpen(suggestions.pickerKey)}>
                {t('menu.picker.more')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              disabled={isBusy}
              onClick={() => inputRef.current?.click()}
            >
              {isBusy ? t('menu.image.uploading') : suggestions && !imageUrl ? t('menu.picker.upload') : selectLabel}
            </Button>
            {suggestions ? (
              <Button
                type="button"
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                disabled={isBusy || suggestions.busy || !suggestions.canSuggest}
                onClick={() => void suggestions.suggest()}
              >
                {suggestions.busy ? t('menu.image.suggesting') : t(imageUrl ? 'menu.image.suggestOther' : 'menu.image.suggest')}
              </Button>
            ) : null}
            {onRemove ? (
              <Button
                type="button"
                variant="danger"
                className="px-3 py-1.5 text-xs"
                disabled={isBusy}
                onClick={onRemove}
              >
                {removeLabel ?? t('menu.image.remove')}
              </Button>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">{helperText}</p>
        </div>
      </div>
      {suggestions?.current?.error ? <Alert variant="error">{suggestions.current.error}</Alert> : null}
      {suggestions?.current?.row ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          {suggestions.current.row.candidates.length ? (
            <>
              <span className="text-xs font-medium text-secondary-foreground">{t('menu.image.suggested')}</span>
              <div className="flex flex-wrap gap-2">
                {suggestions.current.row.candidates.map((candidate, index) => {
                  const active = suggestions.pending?.imageId === candidate.imageId;
                  return (
                    <button
                      key={candidate.imageId}
                      type="button"
                      disabled={isBusy}
                      aria-pressed={active}
                      aria-label={t('menu.image.choice', { count: index + 1 })}
                      onClick={() => suggestions.choose(candidate)}
                      className={`relative h-20 w-20 overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'border-primary' : 'border-border'}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
                      <img src={resolveAssetUrl(candidate.assetPath) ?? ''} alt="" className="h-full w-full object-cover" />
                      {active ? <span aria-hidden="true" className="absolute end-1 top-1 rounded bg-primary px-1 text-xs text-primary-foreground">✓</span> : null}
                    </button>
                  );
                })}
              </div>
            </>
          ) : <p className="text-xs text-muted-foreground">{t('menu.image.noMatch')}</p>}
        </div>
      ) : null}
      {suggestions && (suggestions.pending || suggestions.stale) ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
          <span>{t(suggestions.stale ? 'menu.image.selectionStale' : hasSavedImage ? 'menu.image.replaceOnSave' : 'menu.image.applyOnSave')}</span>
          <Button type="button" variant="secondary" className="px-2 py-1 text-xs" disabled={isBusy} onClick={suggestions.clearChoice}>{t('menu.image.cancelChoice')}</Button>
        </div>
      ) : null}
      {suggestions && pickerOpen === suggestions.pickerKey ? (
        <FoodImagePicker
          source={suggestions.pickerSource}
          title={suggestions.pickerSource.editor.names[0] ?? ''}
          onClose={() => setPickerOpen(null)}
          onChoose={(choice) => { suggestions.chooseManual(choice); setPickerOpen(null); }}
          onUpload={(file) => { setPickerOpen(null); onSelectFile(file); }}
        />
      ) : null}
      <input
        ref={inputRef}
        id={`${idPrefix}-image-input`}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        disabled={isBusy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Reset immediately so selecting the exact same file again still
          // fires a change event next time.
          event.target.value = '';
          if (file) onSelectFile(file);
        }}
      />
    </div>
  );
}
