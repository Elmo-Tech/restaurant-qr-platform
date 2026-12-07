import type { BranchStatus } from '../auth/types';

/** Mirrors the Backend's Branch list item (`GET /restaurants/:id/branches`). */
export interface BranchItem {
  id: string;
  /** The Restaurant default-locale name (also the legacy single-language value). */
  name: string;
  /** Per-locale display names; always includes the default locale for migrated data. */
  translations: { locale: string; name: string }[];
  status: BranchStatus;
  timezone: string;
  phone: string | null;
  address: string | null;
  /** The Branch-specific WhatsApp order number; null = the Branch uses the Restaurant number. */
  whatsappNumber: string | null;
  whatsappRouting: BranchWhatsappRouting;
}

/**
 * Where WhatsApp orders from a Branch go, resolved by the Backend (Branch number, else Restaurant number).
 * `tracking` is NOT_CONNECTED for any number the Restaurant has not connected: such orders are routed but
 * can never be counted as verified received orders.
 */
export interface BranchWhatsappRouting {
  override: string | null;
  restaurantNumber: string | null;
  effectiveNumber: string | null;
  source: 'BRANCH' | 'RESTAURANT' | 'NONE';
  /** The effective number is the Restaurant primary number (inherited, or typed on the Branch): it keeps the Restaurant's tracking. */
  matchesRestaurantNumber: boolean;
  tracking: 'RESTAURANT_CONNECTION' | 'NOT_CONNECTED' | 'NONE';
}

export interface BranchFormValues {
  /** Default-locale name. */
  name: string;
  /** Other active locales: an empty name removes that locale's translation. */
  translations?: { locale: string; name: string }[];
  timezone: string;
  phone: string;
  address: string;
  /** Omitted = leave unchanged; `null` = clear (use the Restaurant number); a string = the normalized "+digits" number. */
  whatsappNumber?: string | null;
  /**
   * DEC-078: the exact effective destination pair the Staff member confirmed (`null` = no destination). The
   * Backend accepts it only while it equals the authoritative pair; otherwise it answers 409 with the fresh one.
   */
  confirmedWhatsappDestination?: { currentNumber: string | null; nextNumber: string | null };
}
