'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useStaffI18n } from '../../../../../lib/i18n/client';
import * as menuApi from '../../../../../lib/menu/api';
import type { Product, ProductAvailability, ProductStatus } from '../../../../../lib/menu/types';
import { ApiError } from '../../../../../lib/api/errors';
import {
  describeError,
  isUnauthenticatedError,
  redirectToLogin,
} from '../../../../../lib/menu/error-message';
import { Alert } from '../../../../../components/ui/Alert';
import { Button } from '../../../../../components/ui/Button';
import { SectionCard } from '../../../../../components/ui/SectionCard';
import { EmptyState } from '../../../../../components/ui/EmptyState';
import { Input } from '../../../../../components/ui/Input';
import { Select } from '../../../../../components/ui/Select';
import { Switch } from '../../../../../components/ui/Switch';
import { LoadingState } from '../../../../../components/ui/LoadingState';
import {
  IconImage,
  IconPencil,
  IconPlus,
  IconSearch,
} from '../../../../../components/staff/icons';
import { DragGrip, MoveArrows, useDragReorder } from '../../../../../components/menu/reorder';
import { AvailabilityBadge, FeaturedBadge, ProductHiddenBadge } from './StatusBadges';
import { resolveAssetUrl } from '../../../../../lib/media/asset-url';

type StatusFilter = 'ALL' | ProductStatus;
type AvailabilityFilter = 'ALL' | 'AVAILABLE' | 'SOLD_OUT';

/** One shared column template so the header and every row line up, with the name taking all the slack (and truncating) instead of pushing the other columns off screen. */
const ROW_GRID = 'xl:grid xl:grid-cols-[24px_44px_minmax(0,1fr)_110px_190px_44px] xl:items-center xl:gap-3';

interface ProductListProps {
  restaurantId: string;
  /** `null` while the "All products" view is selected (or nothing is). */
  categoryId: string | null;
  /** The "All products" view: every Product of the Menu, tagged with its Category, not reorderable. */
  isAllProducts: boolean;
  /** Category id -> display name (for the tag in the "All products" view). */
  categoryNames: Record<string, string>;
  categoryName?: string;
  menuName?: string;
  products: Product[] | null;
  error: string | null;
  onRetry: () => void;
  canManage: boolean;
  currencyCode: string;
  /** A write was confirmed by the Backend: the product's new availability, to show now while the list refreshes. */
  onAvailabilityChanged: (productId: string, availability: ProductAvailability) => void;
  onProductNotFound: () => void;
  /** Drag-and-drop / arrow ordering: gets the full new order of this Category's products. */
  onReorder: (productIds: string[]) => void;
}

/** FT-2, Section 17: shows `Product.primaryImageAssetPath` when present; keeps the existing plain placeholder otherwise. */
function ProductThumbnail({ imageAssetPath }: { imageAssetPath: string | null }) {
  const imageUrl = resolveAssetUrl(imageAssetPath);
  if (imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a Staff-uploaded asset from a runtime-configured API origin, not a Next.js-optimizable static/local image.
      <img
        src={imageUrl}
        alt=""
        className="h-11 w-11 flex-shrink-0 rounded-lg border border-border object-cover"
      />
    );
  }
  return (
    <span className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
      <IconImage className="h-5 w-5" />
    </span>
  );
}

function matchesSearch(product: Product, query: string): boolean {
  if (query.trim() === '') return true;
  const haystack = `${product.translation.name} ${product.translation.description ?? ''}`.toLowerCase();
  return haystack.includes(query.trim().toLowerCase());
}

function AddProductButton({
  restaurantId,
  categoryId,
  variant = 'primary',
}: {
  restaurantId: string;
  /** `null` from the "All products" view: the editor then starts with its own default Category. */
  categoryId: string | null;
  variant?: 'primary' | 'secondary';
}) {
  const { t } = useStaffI18n();
  return (
    <Button asChild variant={variant} size="sm" className="max-lg:h-11">
      <Link
        href={`/staff/restaurants/${restaurantId}/menu/products/new${
          categoryId ? `?categoryId=${categoryId}` : ''
        }`}
      >
        <IconPlus />
        {t('menu.products.add')}
      </Link>
    </Button>
  );
}

/**
 * The Products of the selected Category as one scannable list: image, name
 * (with a one-line description that truncates), price, an availability switch
 * that takes effect immediately, status, and edit. The name column absorbs the
 * slack, so a long description can never push price / availability off screen.
 * Staff drag a row by its grip (desktop) or use the arrows (touch / keyboard)
 * to set the order guests see; ordering is paused while a search or filter
 * hides rows, because the order of a partial list would be ambiguous.
 *
 * Filtering stays purely local over the loaded Category; `basePrice` is the
 * exact string the Backend returned (CLAUDE.md #27). Create / Edit open the
 * dedicated Product Editor route.
 */
export function ProductList({
  restaurantId,
  categoryId,
  isAllProducts,
  categoryNames,
  categoryName,
  menuName,
  products,
  error,
  onRetry,
  canManage,
  currencyCode,
  onAvailabilityChanged,
  onProductNotFound,
  onReorder,
}: ProductListProps) {
  const { t } = useStaffI18n();
  // Availability writes are locked PER PRODUCT: one product's in-flight (or failed) write never freezes the others.
  // The ref is the synchronous lock (state lags one render behind a fast double tap); the state drives the UI.
  const pendingRef = useRef<Set<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [availabilityErrors, setAvailabilityErrors] = useState<Record<string, string>>({});

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [availabilityFilter, setAvailabilityFilter] = useState<AvailabilityFilter>('ALL');

  const isFiltering =
    searchQuery.trim() !== '' || statusFilter !== 'ALL' || availabilityFilter !== 'ALL';

  const filteredProducts = useMemo(() => {
    if (!products) return null;
    return products.filter(
      (product) =>
        matchesSearch(product, searchQuery) &&
        (statusFilter === 'ALL' || product.status === statusFilter) &&
        (availabilityFilter === 'ALL' || product.availability === availabilityFilter),
    );
  }, [products, searchQuery, statusFilter, availabilityFilter]);

  const productIds = useMemo(() => (products ?? []).map((product) => product.id), [products]);
  const canReorder = canManage && !isAllProducts && !isFiltering && (products?.length ?? 0) > 1;
  const reorder = useDragReorder({ ids: productIds, enabled: canReorder, onReorder });

  async function handleSetAvailability(product: Product, available: boolean) {
    if (!canManage || pendingRef.current.has(product.id)) return;
    pendingRef.current.add(product.id);
    setPendingIds(new Set(pendingRef.current));
    setAvailabilityErrors((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
    try {
      const result = await menuApi.updateProductAvailability(
        restaurantId,
        product.id,
        available ? 'AVAILABLE' : 'SOLD_OUT',
      );
      // The server-confirmed value goes into the list at once (the parent then refreshes it), so a row never flashes
      // back to the old state while the refresh is in flight.
      onAvailabilityChanged(product.id, result.availability);
    } catch (submitError) {
      if (isUnauthenticatedError(submitError)) {
        redirectToLogin();
        return;
      }
      if (submitError instanceof ApiError && submitError.code === 'PRODUCT_NOT_FOUND') {
        onProductNotFound();
        return;
      }
      setAvailabilityErrors((current) => ({
        ...current,
        [product.id]: t('menu.products.availabilityFailed', {
          name: `\u2068${product.translation.name}\u2069`,
          reason: describeError(submitError),
        }),
      }));
    } finally {
      pendingRef.current.delete(product.id);
      setPendingIds(new Set(pendingRef.current));
    }
  }

  function clearFilters() {
    setSearchQuery('');
    setStatusFilter('ALL');
    setAvailabilityFilter('ALL');
  }

  const subtitle = isAllProducts
    ? menuName
    : categoryName
      ? menuName
        ? `${categoryName} · ${menuName}`
        : categoryName
      : undefined;
  const hasScope = isAllProducts || categoryId !== null;

  /** Managers get the one-tap switch; read-only members get a static indicator -- never a disabled control. */
  function availabilityControl(product: Product) {
    const availability = product.availability;
    if (!canManage) return <AvailabilityBadge availability={availability} />;
    const available = availability === 'AVAILABLE';
    const pending = pendingIds.has(product.id);
    return (
      <span className="inline-flex items-center gap-1">
        <Switch
          touch
          checked={available}
          label={t('menu.products.availabilityAria', { name: product.translation.name })}
          disabled={pending}
          onCheckedChange={(next) => void handleSetAvailability(product, next)}
        />
        <span className={`text-xs font-medium ${available ? 'text-success' : 'text-destructive'}`}>
          {pending
            ? t('menu.products.updating')
            : available
              ? t('menu.products.state.available')
              : t('menu.products.state.soldOut')}
        </span>
      </span>
    );
  }

  function editLink(product: Product) {
    return (
      <Button asChild variant="ghost" size="icon" className="max-xl:h-11 max-xl:w-11">
        <Link
          href={`/staff/restaurants/${restaurantId}/menu/products/${product.id}?categoryId=${product.categoryId}`}
          aria-label={t('menu.products.editAria', { name: product.translation.name })}
        >
          <IconPencil className="h-4 w-4" />
        </Link>
      </Button>
    );
  }

  return (
    <SectionCard
      className="min-w-0"
      bodyClassName="flex flex-col gap-4"
      title={t('menu.products.title')}
      description={subtitle}
      actions={canManage && hasScope ? <AddProductButton restaurantId={restaurantId} categoryId={categoryId} /> : undefined}
    >
      {!hasScope ? (
        <EmptyState compact title={t('menu.products.selectCategory')} />
      ) : (
        <>
          {error ? (
            <Alert variant="error">
              <div className="flex items-center justify-between gap-4">
                <span>{error}</span>
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  {t('common.retry')}
                </Button>
              </div>
            </Alert>
          ) : null}
          {!canManage && products !== null ? (
            <Alert variant="info">{t('menu.products.readOnlyNote')}</Alert>
          ) : null}

          {products === null && !error ? <LoadingState label={t('menu.products.loading')} /> : null}

          {products !== null && products.length === 0 ? (
            <EmptyState
              icon={<IconImage />}
              title={isAllProducts ? t('menu.products.emptyAllTitle') : t('menu.products.emptyTitle')}
              description={
                !canManage
                  ? t('menu.products.emptyHintReadOnly')
                  : isAllProducts
                    ? t('menu.products.emptyAllHint')
                    : t('menu.products.emptyHint')
              }
              action={
                canManage && hasScope ? (
                  <AddProductButton restaurantId={restaurantId} categoryId={categoryId} variant="secondary" />
                ) : undefined
              }
            />
          ) : null}

          {products !== null && products.length > 0 ? (
            <>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1 sm:max-w-xs">
                  <IconSearch className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder={t('menu.products.searchPlaceholder')}
                    className="ps-8 max-lg:min-h-11"
                    aria-label={t('menu.products.searchAria')}
                  />
                </div>
                <Select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                  className="max-lg:[&_select]:min-h-11 sm:w-52"
                  aria-label={t('menu.products.filterStatus')}
                >
                  <option value="ALL">{t('menu.products.allStatuses')}</option>
                  <option value="ACTIVE">{t('menu.products.state.visible')}</option>
                  <option value="INACTIVE">{t('menu.products.state.hidden')}</option>
                </Select>
                <Select
                  value={availabilityFilter}
                  onChange={(event) => setAvailabilityFilter(event.target.value as AvailabilityFilter)}
                  className="max-lg:[&_select]:min-h-11 sm:w-48"
                  aria-label={t('menu.products.filterAvailability')}
                >
                  <option value="ALL">{t('menu.products.allAvailability')}</option>
                  <option value="AVAILABLE">{t('menu.products.state.available')}</option>
                  <option value="SOLD_OUT">{t('menu.products.state.soldOut')}</option>
                </Select>
              </div>

              {canManage && products.length > 1 && (isAllProducts || isFiltering) ? (
                <p data-testid="reorder-note" className="text-xs text-muted-foreground">
                  {isAllProducts ? t('menu.reorder.allView') : t('menu.reorder.filtered')}
                </p>
              ) : null}

              {filteredProducts && filteredProducts.length === 0 ? (
                <EmptyState
                  compact
                  icon={<IconSearch />}
                  title={t('menu.products.noMatch')}
                  action={
                    <Button variant="secondary" size="sm" className="max-lg:h-11" onClick={clearFilters}>
                      {t('menu.products.clearFilters')}
                    </Button>
                  }
                />
              ) : null}

              {filteredProducts && filteredProducts.length > 0 ? (
                <div className="flex flex-col">
                  {/* Column labels (desktop): the same grid as every row. */}
                  <div
                    className={`hidden border-b border-border px-2 pb-2 text-xs font-medium text-muted-foreground ${ROW_GRID}`}
                    aria-hidden="true"
                  >
                    <span />
                    <span />
                    <span>{t('menu.products.col.product')}</span>
                    <span>{t('menu.products.col.price')}</span>
                    <span>{t('menu.products.col.availability')}</span>
                    <span />
                  </div>

                  <ul className="flex flex-col gap-3 xl:gap-0 xl:divide-y xl:divide-border">
                    {filteredProducts.map((product) => {
                      const index = productIds.indexOf(product.id);
                      const isDragging = reorder.draggingId === product.id;
                      const isOver = reorder.overId === product.id;
                      return (
                        <li
                          key={product.id}
                          data-reorder-row
                          data-product-row
                          {...reorder.rowProps(product.id)}
                          className={`rounded-lg border border-border bg-card p-3 transition-colors xl:rounded-none xl:border-0 xl:bg-transparent xl:px-2 xl:py-3 xl:hover:bg-muted/40 ${ROW_GRID} ${
                            isDragging ? 'opacity-50' : ''
                          } ${isOver ? 'outline outline-2 -outline-offset-2 outline-primary' : ''}`}
                        >
                          {/* grip: desktop only (the arrows are the touch / keyboard path) */}
                          <span className="hidden xl:block">
                            {canReorder ? (
                              <DragGrip
                                name={product.translation.name}
                                handleProps={reorder.handleProps(product.id)}
                              />
                            ) : null}
                          </span>

                          <div className="flex items-start gap-3 xl:contents">
                            <ProductThumbnail imageAssetPath={product.primaryImageAssetPath} />
                            <div className="min-w-0 flex-1 xl:flex-none">
                              <p
                                dir="auto"
                                className="line-clamp-2 font-medium text-foreground [overflow-wrap:anywhere]"
                              >
                                {product.translation.name}
                              </p>
                              {product.featured || product.status === 'INACTIVE' ? (
                                <p className="mt-1 flex flex-wrap items-center gap-1.5">
                                  {product.featured ? <FeaturedBadge /> : null}
                                  {product.status === 'INACTIVE' ? <ProductHiddenBadge /> : null}
                                </p>
                              ) : null}
                              {isAllProducts || product.translation.description ? (
                                <p dir="auto" className="truncate text-xs text-muted-foreground">
                                  {isAllProducts && categoryNames[product.categoryId] ? (
                                    <span className="font-semibold text-secondary-foreground">
                                      {categoryNames[product.categoryId]}
                                      {product.translation.description ? ' · ' : ''}
                                    </span>
                                  ) : null}
                                  {product.translation.description}
                                </p>
                              ) : null}
                              <p className="mt-1 text-sm font-medium text-secondary-foreground xl:hidden">
                                <ProductPrice product={product} currencyCode={currencyCode} />
                              </p>
                            </div>
                          </div>

                          <span className="hidden whitespace-nowrap text-sm font-medium text-foreground xl:block">
                            <ProductPrice product={product} currencyCode={currencyCode} />
                          </span>

                          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 xl:mt-0 xl:contents">
                            {availabilityControl(product)}
                            <span className="ms-auto flex items-center gap-1 xl:ms-0 xl:justify-end">
                              {canReorder ? (
                                <MoveArrows
                                  name={product.translation.name}
                                  index={index}
                                  count={productIds.length}
                                  onMove={(delta) => reorder.moveBy(product.id, delta)}
                                  className="xl:hidden [&_button]:h-11 [&_button]:w-11"
                                />
                              ) : null}
                              {canManage ? editLink(product) : null}
                            </span>
                          </div>
                          {availabilityErrors[product.id] ? (
                            <p role="alert" className="mt-2 text-xs text-destructive xl:col-span-full">
                              {availabilityErrors[product.id]}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}
            </>
          ) : null}
        </>
      )}
    </SectionCard>
  );
}

/** The list price: the original struck through with the discounted price while a discount is active, and a small state badge otherwise. */
function ProductPrice({ product, currencyCode }: { product: Product; currencyCode: string }) {
  const { t } = useStaffI18n();
  const discount = product.discount;
  if (!discount) {
    return (
      <bdi dir="ltr">
        {product.basePrice} {currencyCode}
      </bdi>
    );
  }
  return (
    <span className="flex flex-col items-start gap-0.5">
      {discount.state === 'ACTIVE' && discount.discountedPrice ? (
        <>
          <bdi dir="ltr" className="text-xs font-normal text-muted-foreground line-through">
            {product.basePrice} {currencyCode}
          </bdi>
          <bdi dir="ltr">
            {discount.discountedPrice} {currencyCode}
          </bdi>
        </>
      ) : (
        <bdi dir="ltr">
          {product.basePrice} {currencyCode}
        </bdi>
      )}
      <span
        className={`rounded-full px-1.5 py-0.5 text-[11px] font-medium ${
          discount.state === 'ACTIVE' ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground'
        }`}
      >
        {t(`product.discount.listBadge.${discount.state}` as const)}
      </span>
    </span>
  );
}
