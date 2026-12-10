'use client';

import { memo } from 'react';
import { ItemPromotionLabel, MenuItemPrice } from '../../../../components/guest/MenuItemPrice';
import { Price } from '../../../../components/guest/Price';
import { resolveAssetUrl } from '../../../../lib/media/asset-url';
import type { PublicMenuCopy } from '../../../../lib/public-menu/copy';
import type { MakkbozPriceDisplay } from '../../../../lib/public-menu/makkboz-settings';
import { cheapestMenuSize, menuItemPrice } from '../../../../lib/public-menu/menu-item-price';
import type { PublicMenuProduct } from '../../../../lib/public-menu/types';
import { VerdeImage as MakkbozImage } from '../verde/VerdeImage';
import { MakkbozOrnament } from './MakkbozArt';

/**
 * One dish of the Makkboz menu. A dish with a photo is a photo card; a dish without one (most of this menu) is a
 * clean text card, so nothing looks unfinished and no unrelated photo is borrowed. Prices, sizes, discounts and
 * availability come straight from the shared Guest menu data; the "+" opens the product sheet whenever a choice is
 * needed (sizes or options) and adds directly otherwise.
 *
 * The whole card opens the product sheet while the dish can be ordered. There is ONE opener, the title button
 * (`.m-card-open`): its `::after` stretches over the card (see makkboz-approved.css), so a tap on a photo, a blank area
 * or the price is a tap on that single button -- no second button, no card-level handler, no duplicate event. The
 * favourite, "+" and stepper sit above that layer and keep their own behaviour. A sold-out or browse-only dish renders
 * no opener at all, so nothing on it is clickable.
 */
function MakkbozCardImpl({
  product,
  currency,
  copy,
  canOrder,
  categoryLabel,
  priceDisplay,
  isFavorite,
  simpleQuantity,
  totalQuantity,
  onToggleFavorite,
  onOpen,
  onQuickAdd,
  onIncrement,
  onDecrement,
}: {
  product: PublicMenuProduct;
  currency: string;
  copy: PublicMenuCopy;
  canOrder: boolean;
  /** Shown above the name only when results come from different sections (search, favorites). */
  categoryLabel: string | null;
  priceDisplay: MakkbozPriceDisplay;
  isFavorite: boolean;
  simpleQuantity: number;
  totalQuantity: number;
  onToggleFavorite: (productId: string) => void;
  onOpen: (product: PublicMenuProduct) => void;
  onQuickAdd: (product: PublicMenuProduct) => void;
  onIncrement: (productId: string) => void;
  onDecrement: (productId: string) => void;
}) {
  const imageUrl = resolveAssetUrl(product.primaryImageAssetPath);
  const sizes = product.variants ?? [];
  const hasSizes = sizes.length > 0;
  const needsChoice = product.modifierGroups.length > 0 || hasSizes;
  const isSoldOut = product.availability === 'SOLD_OUT';
  const interactive = canOrder && !isSoldOut;
  const showStepper = interactive && !needsChoice && simpleQuantity > 0;
  const cheapest = cheapestMenuSize(product);
  const showsSizeList = hasSizes && priceDisplay === 'ALL_VARIANTS';
  const price = menuItemPrice(product, cheapest, !showsSizeList);
  const tag = isSoldOut ? copy.soldOut : product.featured ? copy.featured : null;

  return (
    <article className={`m-card${imageUrl ? ' has-photo' : ''}${isSoldOut ? ' is-soldout' : ''}`}>
      <div className="m-card-media">
        {imageUrl ? (
          <span className="m-card-photo" aria-hidden="true">
            <MakkbozImage src={imageUrl} fallback={<MakkbozOrnament />} />
          </span>
        ) : (
          <span className="m-card-ornament" aria-hidden="true"><MakkbozOrnament /></span>
        )}
        <button
          type="button"
          className={`m-fav${isFavorite ? ' is-favorite' : ''}`}
          aria-pressed={isFavorite}
          aria-label={isFavorite ? copy.makkbozFavoriteRemove(product.name) : copy.makkbozFavoriteAdd(product.name)}
          onClick={() => onToggleFavorite(product.id)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.5c0 5.6-8.8 11.2-8.8 11.2S3.2 14.1 3.2 8.5A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 8.8 1.9Z" /></svg>
        </button>
        {tag ? <span className={`m-card-tag${isSoldOut ? ' is-soldout' : ''}`}>{tag}</span> : null}
      </div>

      <div className="m-card-body">
        {categoryLabel ? <span className="m-card-category"><bdi>{categoryLabel}</bdi></span> : null}
        <h4 className="m-card-title">
          {interactive ? (
            <button type="button" data-open className="m-card-open" onClick={() => onOpen(product)}>
              <bdi>{product.name}</bdi>
            </button>
          ) : (
            <bdi>{product.name}</bdi>
          )}
        </h4>
        {product.description ? <p className="m-card-desc" dir="auto">{product.description}</p> : null}
        {showsSizeList ? (
          <ul className="m-card-sizes">
            {sizes.map((size) => (
              <li key={size.id}>
                <bdi>{size.name}</bdi>
                <Price amount={menuItemPrice(product, size, false).current} currency={currency} className="m-size-price" currencyClassName="m-size-unit" />
                <ItemPromotionLabel promotion={size.itemPromotion ?? null} currency={currency} copy={copy} />
              </li>
            ))}
          </ul>
        ) : null}

        <div className="m-card-footer">
          <div className="m-card-price">
            {isSoldOut ? (
              <span className="m-unavailable">{copy.unavailableNow}</span>
            ) : (
              <>
                <span className="m-price-unit-label">{sizes.length > 1 ? copy.fromPrice : ' '}</span>
                <MenuItemPrice
                  {...price}
                  promotion={showsSizeList ? null : price.promotion}
                  currency={currency}
                  copy={copy}
                  className="m-price"
                  currencyClassName="m-price-unit"
                  originalClassName="m-price-was"
                />
              </>
            )}
          </div>
          {interactive ? (
            showStepper ? (
              <div className="m-stepper" role="group" aria-label={product.name}>
                <button type="button" onClick={() => onDecrement(product.id)} aria-label={simpleQuantity <= 1 ? copy.removeAria(product.name) : copy.decreaseAria(product.name)}>−</button>
                <span aria-live="polite">{simpleQuantity}</span>
                <button type="button" onClick={() => onIncrement(product.id)} aria-label={copy.increaseAria(product.name)}>+</button>
              </div>
            ) : (
              <button type="button" className="m-add" onClick={() => (needsChoice ? onOpen(product) : onQuickAdd(product))} aria-label={copy.addAria(product.name)}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
                {totalQuantity > 0 ? (
                  <span className="m-add-count">
                    {totalQuantity}
                    <span className="sr-only"> · {copy.inOrderCount(totalQuantity)}</span>
                  </span>
                ) : null}
              </button>
            )
          ) : null}
        </div>
      </div>
    </article>
  );
}

export const MakkbozCard = memo(MakkbozCardImpl);
