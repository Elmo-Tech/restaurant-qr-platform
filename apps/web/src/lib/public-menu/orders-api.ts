import { apiFetch } from '../api/client';
import { ApiError } from '../api/errors';
import type { GuestOrderView } from './types';

export interface SubmitGuestOrderItem {
  /** A product line. Exactly one of `productId` / `offerId` is sent (DEC-069). */
  productId?: string;
  quantity: number;
  /** Selected Modifier Option IDENTITY only -- never a price/name (CRITICAL MONEY RULE, CLAUDE.md #27). */
  modifierOptionIds?: string[];
  /** The chosen size IDENTITY (DEC-041) -- never a price or name; omitted for a product without sizes. */
  variantId?: string | null;
  /** An Offer line (DEC-069): the Offer's identity and the Guest's choices (identities and quantities only). */
  offerId?: string;
  offerChoices?: { slotId: string; optionId: string; quantity: number }[];
}

/** FT-7: Pickup-only checkout fields; omitted entirely for a TABLE QR. */
export interface SubmitPickupCheckout {
  fulfillment: 'PICKUP' | 'DELIVERY';
  branchId: string | null;
  customerName: string;
  customerPhone: string;
  customerNotes: string;
  /** FT-8, DELIVERY only: zone IDENTITY and address text -- never a fee/minimum/total (the Backend resolves those). */
  deliveryZoneId: string | null;
  deliveryAddress: string;
  deliveryBuilding: string;
  deliveryFloor: string;
  deliveryApartment: string;
  deliveryLandmark: string;
}

/** WhatsApp ordering (DEC-042): the Backend's ready-to-send message and link for a priced cart. Nothing is stored. */
export interface WhatsappOrderView {
  message: string;
  whatsappUrl: string;
  total: string;
  currencyCode: string;
  /**
   * Where the message goes and whether it can be receipt-verified. Informational only: the order is
   * received only when the Guest sends the message in WhatsApp, never because this response exists.
   */
  routing?: {
    source: 'BRANCH' | 'RESTAURANT';
    tracking: 'VERIFIABLE' | 'NOT_VERIFIABLE';
    trackingReason: 'DESTINATION_NOT_CONNECTED' | 'CONNECTION_NOT_VERIFIED' | null;
  };
}

export type SubmitGuestOrderResult =
  | { outcome: 'success'; data: GuestOrderView }
  | { outcome: 'itemsUnavailable' }
  | { outcome: 'notFound' }
  | { outcome: 'pickupDetailsRequired' }
  /** 400 VALIDATION_ERROR: the API refused specific fields; each has a stable code (INVALID_PHONE, TOO_SHORT ...). Nothing was created. */
  | { outcome: 'invalidFields'; fields: { field: string; code: string }[] }
  | { outcome: 'pickupBranchInvalid' }
  | { outcome: 'pickupUnavailable' }
  /** DEC-042: WhatsApp ordering is off (409 WHATSAPP_ORDERING_UNAVAILABLE). */
  | { outcome: 'whatsappUnavailable' }
  /** DEC-042: WhatsApp ordering is on, so the app takes no Pickup / Delivery order (409 ORDER_VIA_WHATSAPP_ONLY). */
  | { outcome: 'whatsappOnly' }
  /** The selected Branch has no usable WhatsApp number to receive the order (409 WHATSAPP_DESTINATION_UNAVAILABLE). Nothing was sent. */
  | { outcome: 'whatsappDestinationUnavailable' }
  /** DEC-042: the Branch is closed right now (409 BRANCH_CLOSED). Nothing was created. */
  | { outcome: 'branchClosed' }
  /** Table Sessions: staff closed ordering for this table (409 TABLE_ORDERING_UNAVAILABLE). Nothing was created. */
  | { outcome: 'tableOrderingUnavailable' }
  /** DEC-038: the Restaurant switched ordering off for this channel (409 ORDERING_DISABLED). Nothing was created. */
  | { outcome: 'orderingDisabled' }
  | { outcome: 'deliveryDetailsRequired' }
  | { outcome: 'deliveryZoneInvalid' }
  | { outcome: 'deliveryUnavailable' }
  | { outcome: 'minimumNotMet'; zoneName: string | null; minimumOrder: string | null }
  /**
   * The total changed since the Guest reviewed the quote (PRICE_CHANGED, API_CONVENTIONS.md #75).
   * Nothing was created. Request a fresh quote and ask the Guest to confirm again.
   */
  | { outcome: 'priceChanged'; total: string | null }
  /** DEC-069: an offer in the cart is gone, switched off, not valid today, or the package no longer has Offers (409 OFFER_UNAVAILABLE). Nothing was created. */
  | { outcome: 'offerUnavailable'; offerIds: string[] }
  /** DEC-069: an offer's slots or options changed since the Guest chose (409 OFFER_CHANGED). Nothing was created. */
  | { outcome: 'offerChanged'; offerIds: string[] }
  /** API_CONVENTIONS.md #80: this request id already belongs to a different order (409 IDEMPOTENCY_KEY_REUSED). Nothing was created; the caller must drop the pending attempt so the next submit gets a fresh id. */
  | { outcome: 'idempotencyKeyReused' }
  | { outcome: 'networkError' };

/**
 * Table Sessions: the advisory Table QR ordering availability behind the Guest
 * "Check again" action. `unknown` for any failure (offline, 404): the caller
 * must never treat that as "open" or as "closed" -- the order endpoint remains
 * the authority and re-checks on every submission.
 */
export async function getTableOrdering(
  publicCode: string,
): Promise<'AVAILABLE' | 'CLOSED' | 'DISABLED' | 'unknown'> {
  try {
    const body = await apiFetch<{
      data: { tableOrdering: 'AVAILABLE' | 'CLOSED' | 'DISABLED' };
    }>(`/public/qr/${encodeURIComponent(publicCode)}/table-ordering`);
    if (body.data.tableOrdering === 'DISABLED') return 'DISABLED';
    return body.data.tableOrdering === 'CLOSED' ? 'CLOSED' : 'AVAILABLE';
  } catch {
    return 'unknown';
  }
}

/**
 * FT-5: the one Guest Order-submission request -- a genuine browser
 * `fetch` (via the existing `apiFetch` transport, same as every other
 * client-side mutation in this app), never a Server Component transport,
 * since it only ever runs in response to a Guest tapping "Place Order".
 * The selected identities and fulfillment details describe the cart. The
 * last quoted total is sent only as a staleness check; the Backend reprices.
 */
export async function submitGuestOrder(
  publicCode: string,
  clientRequestId: string,
  items: SubmitGuestOrderItem[],
  pickup: SubmitPickupCheckout | null,
  locale: string | null,
  expectedTotal: string,
): Promise<SubmitGuestOrderResult> {
  const result = await sendOrder('orders', publicCode, clientRequestId, items, pickup, locale, expectedTotal);
  return result.outcome === 'whatsappSuccess' ? { outcome: 'networkError' } : result;
}

export type SubmitWhatsappOrderResult =
  | { outcome: 'whatsappSuccess'; data: WhatsappOrderView }
  | Exclude<SubmitGuestOrderResult, { outcome: 'success' }>;

/**
 * DEC-042: prices the cart exactly like a real order and returns the WhatsApp message and link;
 * no order is created, so there is no idempotency to keep.
 */
export async function submitWhatsappOrder(
  publicCode: string,
  items: SubmitGuestOrderItem[],
  pickup: SubmitPickupCheckout | null,
  locale: string | null,
  expectedTotal: string,
  newRequestId: string,
): Promise<SubmitWhatsappOrderResult> {
  const result = await sendOrder('whatsapp-order', publicCode, newRequestId, items, pickup, locale, expectedTotal);
  return result.outcome === 'success' ? { outcome: 'networkError' } : result;
}

async function sendOrder(
  route: 'orders' | 'whatsapp-order',
  publicCode: string,
  clientRequestId: string,
  items: SubmitGuestOrderItem[],
  pickup: SubmitPickupCheckout | null,
  /** The menu content language the Guest is browsing in; the Backend localizes Branch and zone names in the confirmation with it. Display only. */
  locale: string | null,
  /** The total payable the Guest was shown (a staleness check only -- the Backend recomputes every amount). */
  expectedTotal: string,
): Promise<SubmitGuestOrderResult | { outcome: 'whatsappSuccess'; data: WhatsappOrderView }> {
  try {
    const body = await apiFetch<{ data: GuestOrderView | WhatsappOrderView }>(
      `/public/qr/${encodeURIComponent(publicCode)}/${route}`,
      {
        method: 'POST',
        body: {
          clientRequestId,
          ...(locale ? { locale } : {}),
          expectedTotal,
          items,
          ...(pickup
            ? {
                fulfillment: pickup.fulfillment,
                ...(pickup.branchId ? { branchId: pickup.branchId } : {}),
                customerName: pickup.customerName.trim(),
                customerPhone: pickup.customerPhone.trim(),
                ...(pickup.customerNotes.trim() ? { customerNotes: pickup.customerNotes.trim() } : {}),
                ...(pickup.fulfillment === 'DELIVERY'
                  ? {
                      ...(pickup.deliveryZoneId ? { deliveryZoneId: pickup.deliveryZoneId } : {}),
                      deliveryAddress: pickup.deliveryAddress.trim(),
                      ...(pickup.deliveryBuilding.trim() ? { deliveryBuilding: pickup.deliveryBuilding.trim() } : {}),
                      ...(pickup.deliveryFloor.trim() ? { deliveryFloor: pickup.deliveryFloor.trim() } : {}),
                      ...(pickup.deliveryApartment.trim() ? { deliveryApartment: pickup.deliveryApartment.trim() } : {}),
                      ...(pickup.deliveryLandmark.trim() ? { deliveryLandmark: pickup.deliveryLandmark.trim() } : {}),
                    }
                  : {}),
              }
            : {}),
        },
      },
    );
    return route === 'whatsapp-order'
      ? { outcome: 'whatsappSuccess', data: body.data as WhatsappOrderView }
      : { outcome: 'success', data: body.data as GuestOrderView };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.code === 'ORDER_ITEM_UNAVAILABLE') {
        return { outcome: 'itemsUnavailable' };
      }
      if (error.code === 'OFFER_UNAVAILABLE' || error.code === 'OFFER_CHANGED') {
        const raw = (error.details as { offerIds?: unknown } | undefined)?.offerIds;
        const offerIds = Array.isArray(raw)
          ? raw.filter((id): id is string => typeof id === 'string')
          : [];
        return error.code === 'OFFER_UNAVAILABLE'
          ? { outcome: 'offerUnavailable', offerIds }
          : { outcome: 'offerChanged', offerIds };
      }
      if (error.code === 'VALIDATION_ERROR') {
        const raw = (error.details as { fields?: unknown } | undefined)?.fields;
        const fields = Array.isArray(raw)
          ? raw.flatMap((entry: { field?: unknown; code?: unknown }) =>
              typeof entry?.field === 'string' && typeof entry?.code === 'string'
                ? [{ field: entry.field, code: entry.code }]
                : [],
            )
          : [];
        if (fields.length > 0) return { outcome: 'invalidFields', fields };
      }
      if (error.code === 'PICKUP_CUSTOMER_DETAILS_REQUIRED') {
        return { outcome: 'pickupDetailsRequired' };
      }
      if (error.code === 'PICKUP_BRANCH_REQUIRED' || error.code === 'PICKUP_BRANCH_INVALID') {
        return { outcome: 'pickupBranchInvalid' };
      }
      if (error.code === 'DELIVERY_DETAILS_REQUIRED') {
        return { outcome: 'deliveryDetailsRequired' };
      }
      if (error.code === 'DELIVERY_ZONE_INVALID') {
        return { outcome: 'deliveryZoneInvalid' };
      }
      if (error.code === 'DELIVERY_UNAVAILABLE') {
        return { outcome: 'deliveryUnavailable' };
      }
      if (error.code === 'DELIVERY_MINIMUM_NOT_MET') {
        const details = (error.details ?? {}) as { zoneName?: unknown; minimumOrder?: unknown };
        return {
          outcome: 'minimumNotMet',
          zoneName: typeof details.zoneName === 'string' ? details.zoneName : null,
          minimumOrder: typeof details.minimumOrder === 'string' ? details.minimumOrder : null,
        };
      }
      if (error.code === 'BRANCH_CLOSED') {
        return { outcome: 'branchClosed' };
      }
      if (error.code === 'ORDER_VIA_WHATSAPP_ONLY') {
        return { outcome: 'whatsappOnly' };
      }
      if (error.code === 'WHATSAPP_ORDERING_UNAVAILABLE') {
        return { outcome: 'whatsappUnavailable' };
      }
      if (error.code === 'WHATSAPP_DESTINATION_UNAVAILABLE') {
        return { outcome: 'whatsappDestinationUnavailable' };
      }
      if (error.code === 'PICKUP_UNAVAILABLE') {
        return { outcome: 'pickupUnavailable' };
      }
      if (error.code === 'TABLE_ORDERING_UNAVAILABLE') {
        return { outcome: 'tableOrderingUnavailable' };
      }
      if (error.code === 'ORDERING_DISABLED') {
        return { outcome: 'orderingDisabled' };
      }
      if (error.code === 'PRICE_CHANGED') {
        const details = (error.details ?? {}) as { pricing?: { total?: unknown } };
        const total = details.pricing?.total;
        return { outcome: 'priceChanged', total: typeof total === 'string' ? total : null };
      }
      if (error.code === 'QR_NOT_FOUND') {
        return { outcome: 'notFound' };
      }
      if (error.code === 'IDEMPOTENCY_KEY_REUSED') {
        return { outcome: 'idempotencyKeyReused' };
      }
    }
    // Section 23: any other failure (network failure, unexpected 5xx,
    // validation edge case) is a generic, guest-safe "try again" --
    // the Cart is left completely untouched by the caller either way.
    return { outcome: 'networkError' };
  }
}
