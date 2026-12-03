'use client';

import { useEffect, useRef, useState } from 'react';
import { useStaffI18n } from '../../lib/i18n/client';
import { resolveAssetUrl } from '../../lib/media/asset-url';
import { getPickerOptions, getPickerPage, type ChosenFoodImage, type PickerCandidate, type PickerLabel, type PickerOptions, type PickerPage, type PickerQuery, type PickerSource } from '../../lib/menu/food-image-api';
import { describeError, isUnauthenticatedError, redirectToLogin } from '../../lib/menu/error-message';
import { Alert } from '../ui/Alert';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Select } from '../ui/Select';

type Selection = { candidate: PickerCandidate; contextKey: string };

export function FoodImagePicker({ source, title, onClose, onChoose, onUpload, onRemoveUpload }: {
  source: PickerSource;
  title: string;
  onClose: () => void;
  onChoose: (image: ChosenFoodImage) => void;
  onUpload?: (file: File) => void | Promise<void>;
  onRemoveUpload?: (imageId: string) => Promise<void>;
}) {
  const { t, locale } = useStaffI18n();
  const [mode, setMode] = useState<PickerQuery['mode']>('ALTERNATIVES');
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [groupId, setGroupId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [tagId, setTagId] = useState('');
  const [options, setOptions] = useState<PickerOptions | null>(null);
  const [optionError, setOptionError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; page: PickerPage | null; error: string | null } | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [noAlternatives, setNoAlternatives] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const request = JSON.stringify({ source, query: mode === 'ALTERNATIVES' ? { mode, page } : {
    mode, page, search: search || undefined, groupId: groupId || undefined,
    categoryId: categoryId || undefined, subcategoryId: subcategoryId || undefined,
    tagIds: tagId ? [tagId] : undefined,
  } });
  const key = request + ':' + attempt;
  const current = result?.key === key ? result : null;
  const loading = !current;

  useEffect(() => {
    const controller = new AbortController();
    getPickerOptions(source.restaurantId, controller.signal).then(value => {
      if (!controller.signal.aborted) { setOptions(value); setOptionError(null); }
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (isUnauthenticatedError(error)) redirectToLogin();
      else setOptionError(describeError(error));
    });
    return () => controller.abort();
  }, [source.restaurantId, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    const input = JSON.parse(request) as { source: PickerSource; query: PickerQuery };
    getPickerPage(input.source, input.query, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setResult({ key, page: value, error: null });
      if (input.query.mode === 'ALTERNATIVES' && input.query.page === 1 &&
          !value.candidates.length && !value.hasMore) {
        setNoAlternatives(true);
        setMode('LIBRARY');
      }
      setSelected(previous => previous?.contextKey === value.contextKey ? previous : null);
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (isUnauthenticatedError(error)) { redirectToLogin(); return; }
      setResult({ key, page: null, error: describeError(error) });
    });
    return () => controller.abort();
  }, [request, key]);

  useEffect(() => {
    const timeout = setTimeout(() => { setSearch(searchText.trim()); setPage(1); }, 300);
    return () => clearTimeout(timeout);
  }, [searchText]);

  const label = (row: PickerLabel) => locale === 'ar' ? row.nameAr : row.nameEn;
  const candidates = current?.page?.candidates ?? [];
  const active = selected && current?.page?.contextKey === selected.contextKey ? selected : null;
  const staged = current?.page?.stagedUpload;
  const tiers = ['EXACT','CONTEXTUAL','CATEGORY','LIBRARY'] as const;
  const tierLabel = { EXACT: 'menu.picker.exact', CONTEXTUAL: 'menu.picker.contextual', CATEGORY: 'menu.picker.category', LIBRARY: 'menu.picker.library' } as const;
  function switchMode(next: PickerQuery['mode']) { setMode(next); setPage(1); }
  function clearFilters() { setSearchText(''); setSearch(''); setGroupId(''); setCategoryId(''); setSubcategoryId(''); setTagId(''); setPage(1); }

  async function upload(file: File) {
    if (!onUpload) return;
    setUploading(true); setUploadError(null);
    try { await onUpload(file); } catch (error) {
      if (isUnauthenticatedError(error)) redirectToLogin();
      else setUploadError(describeError(error));
    } finally { setUploading(false); }
  }

  async function removeUpload(imageId: string) {
    if (!onRemoveUpload || uploading) return;
    setUploading(true); setUploadError(null);
    try {
      await onRemoveUpload(imageId);
      setSelected(previous => previous?.candidate.imageId === imageId ? null : previous);
      setAttempt(value => value + 1);
    } catch (error) {
      if (isUnauthenticatedError(error)) redirectToLogin();
      else setUploadError(describeError(error));
    } finally { setUploading(false); }
  }

  function filter(name: string, value: string, rows: PickerLabel[], change: (id: string) => void) {
    return <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
      {name}
      <Select value={value} onChange={event => { change(event.target.value); setPage(1); }}>
        <option value="">{t('menu.picker.all')}</option>
        {rows.map(row => <option key={row.id} value={row.id}>{label(row)}</option>)}
      </Select>
    </label>;
  }

  return <Dialog open portal wide mobileSheet title={t('menu.picker.title')} subtitle={title}
    isSubmitting={uploading} submitDisabled={!active || loading} submitLabel={t('menu.picker.apply')}
    onClose={onClose} onSubmit={event => {
      event.preventDefault();
      if (active && !loading) onChoose({ imageId: active.candidate.imageId, expectedRevision: active.candidate.expectedRevision,
        assetPath: active.candidate.assetPath, manual: true, contextKey: active.contextKey,
        ...(active.candidate.upload ? { upload: true } : {}) });
    }}>
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={mode === 'ALTERNATIVES' ? 'primary' : 'secondary'} aria-pressed={mode === 'ALTERNATIVES'} className="min-w-0 flex-1 whitespace-normal" onClick={() => switchMode('ALTERNATIVES')}>{t('menu.picker.alternatives')}</Button>
        <Button type="button" size="sm" variant={mode === 'LIBRARY' ? 'primary' : 'secondary'} aria-pressed={mode === 'LIBRARY'} className="min-w-0 flex-1 whitespace-normal" onClick={() => switchMode('LIBRARY')}>{t('menu.picker.library')}</Button>
      </div>
      {onUpload ? <><Button type="button" variant="secondary" className="self-start" disabled={uploading} onClick={() => fileRef.current?.click()}>{t('menu.picker.upload')}</Button>
        <input ref={fileRef} type="file" className="hidden" accept="image/jpeg,image/png,image/webp" onChange={event => {
          const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file);
        }} /></> : null}
      <p className="text-xs text-muted-foreground">{t('menu.picker.manual')}</p>
      {noAlternatives && mode === 'LIBRARY' ? <p className="text-xs text-muted-foreground">{t('menu.picker.empty')}</p> : null}
      {mode === 'LIBRARY' ? <div className="flex flex-col gap-2">
        <input aria-label={t('menu.picker.search')} placeholder={t('menu.picker.search')} value={searchText}
          onChange={event => setSearchText(event.target.value)} maxLength={120}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
          className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        {options ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {filter(t('menu.picker.group'), groupId, options.groups, id => { setGroupId(id); setCategoryId(''); setSubcategoryId(''); })}
          {filter(t('menu.picker.categoryFilter'), categoryId, options.categories.filter(row => !groupId || row.groupId === groupId), id => { setCategoryId(id); setSubcategoryId(''); })}
          {filter(t('menu.picker.subcategory'), subcategoryId, options.subcategories.filter(row => categoryId ? row.categoryId === categoryId : !groupId || options.categories.some(c => c.id === row.categoryId && c.groupId === groupId)), setSubcategoryId)}
          {filter(t('menu.picker.tags'), tagId, options.tags, setTagId)}
        </div> : optionError ? <Alert variant="warning">{optionError}</Alert> : null}
        <Button type="button" size="sm" variant="ghost" className="self-start" onClick={clearFilters}>{t('menu.picker.clear')}</Button>
      </div> : null}
      {uploadError ? <Alert variant="error">{uploadError}</Alert> : null}
      {loading ? <p role="status" className="text-sm text-muted-foreground">{t('menu.picker.loading')}</p> : current?.error ? <div className="flex flex-col gap-2"><Alert variant="error">{current.error}</Alert><Button type="button" size="sm" variant="secondary" onClick={() => setAttempt(value => value + 1)}>{t('menu.picker.retry')}</Button></div> : null}
      {!loading && !current?.error && !candidates.length ? <p role="status" className="text-sm text-muted-foreground">{t(mode === 'LIBRARY' ? 'menu.picker.noResults' : 'menu.picker.empty')}</p> : null}
      {staged ? <section className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{t('menu.picker.uploaded')}</h3>
          {onRemoveUpload ? <Button type="button" variant="ghost" size="sm" disabled={uploading} onClick={() => void removeUpload(staged.imageId)}>{t('menu.picker.removeUpload')}</Button> : null}
        </div>
        <button type="button" aria-pressed={active?.candidate.imageId === staged.imageId}
          onClick={() => setSelected({ candidate: { ...staged, name: t('menu.picker.uploaded'), tier: 'LIBRARY' }, contextKey: staged.contextKey })}
          className={`relative w-24 overflow-hidden rounded-lg border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring ${active?.candidate.imageId === staged.imageId ? 'border-primary' : 'border-border'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
          <img src={resolveAssetUrl(staged.assetPath) ?? ''} alt={t('menu.picker.uploaded')} className="aspect-square w-full object-cover" />
        </button>
      </section> : null}
      {tiers.map(tier => {
        const images = candidates.filter(candidate => candidate.tier === tier);
        if (!images.length) return null;
        return <section key={tier} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium text-foreground">{t(tierLabel[tier])}</h3>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {images.map(candidate => {
              const checked = active?.candidate.imageId === candidate.imageId && active.candidate.expectedRevision === candidate.expectedRevision;
              return <button key={candidate.imageId} type="button" aria-pressed={checked} aria-label={candidate.name}
                onClick={() => current?.page && setSelected({ candidate, contextKey: current.page.contextKey })}
                className={`relative min-w-0 overflow-hidden rounded-lg border-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring ${checked ? 'border-primary' : 'border-border'}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
                <img src={resolveAssetUrl(candidate.assetPath) ?? ''} loading="lazy" alt="" className="aspect-square w-full object-cover" />
                {checked ? <span aria-hidden="true" className="absolute end-1 top-1 rounded bg-primary px-1 text-xs text-primary-foreground">✓</span> : null}
                <span dir="auto" className="block truncate px-1.5 py-1 text-xs text-muted-foreground">{candidate.name}</span>
              </button>;
            })}
          </div>
        </section>;
      })}
      {!loading && current?.page && (page > 1 || current.page.hasMore) ? <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>{t('menu.picker.previous')}</Button>
        <span className="text-xs tabular-nums">{page}</span>
        <Button type="button" variant="secondary" size="sm" disabled={!current.page.hasMore} onClick={() => setPage(value => value + 1)}>{t('menu.picker.next')}</Button>
      </div> : null}
      {active ? <div className="flex items-center gap-2 rounded-md border border-border p-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- runtime media path */}
        <img src={resolveAssetUrl(active.candidate.assetPath) ?? ''} alt="" className="h-10 w-10 rounded object-cover" />
        <span dir="auto" className="min-w-0 truncate text-xs">{t('menu.picker.selected')}: {active.candidate.name}</span>
      </div> : null}

    </div>
  </Dialog>;
}
