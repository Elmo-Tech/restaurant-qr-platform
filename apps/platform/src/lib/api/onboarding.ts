import { platformFetch } from "./client";
import { PLATFORM_API } from "./config";
import { ApiError } from "./errors";
import type { LeadKind, LeadStatus } from "./leads";
import type { RemovalImpact, RemovalSummary } from "../onboarding-removal";
import type { BrandingKind } from "../onboarding-branding";
import type { OnboardingStep } from "../onboarding-steps";

export { ONBOARDING_STEPS, stepsForMode, type OnboardingStep } from "../onboarding-steps";

/** Mirrors the Platform onboarding case API. */
export const ONBOARDING_STATUSES = [
  "DRAFT",
  "READY_FOR_REVIEW",
  "PROVISIONING",
  "MENU_SETUP",
  "READY",
  "DELIVERED",
  "FAILED",
  "CANCELLED",
] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];
export type OnboardingMode = "REAL" | "TRIAL" | "DEMO";
export const BUSINESS_TYPES = ["RESTAURANT", "CAFE", "SWEETS", "OTHER"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** Server problem codes (stable); each has a message `onboarding.problem.<CODE>`. */
export const CUSTOMER_PROBLEMS = [
  "RESTAURANT_NAME_INVALID",
  "BUSINESS_TYPE_REQUIRED",
  "BRANCH_NAME_INVALID",
  "COUNTRY_INVALID",
  "CURRENCY_INVALID",
  "TIMEZONE_INVALID",
  "DEFAULT_LOCALE_INVALID",
  "ADDITIONAL_LOCALES_INVALID",
  "RESTAURANT_PHONE_INVALID",
  "RESTAURANT_WHATSAPP_INVALID",
  "ADDRESS_TOO_LONG",
  "RESTAURANT_FACEBOOK_URL_INVALID",
  "RESTAURANT_INSTAGRAM_URL_INVALID",
  "RESTAURANT_WEBSITE_URL_INVALID",
  "OWNER_NAME_INVALID",
  "OWNER_PHONE_INVALID",
  "OWNER_EMAIL_INVALID",
  "OWNER_FACEBOOK_URL_INVALID",
  "OWNER_ADDITIONAL_CONTACT_TOO_LONG",
  "ACQUISITION_REQUIRED",
  "ACQUISITION_INVALID",
  "AD_REFERENCE_TOO_LONG",
] as const;
export const MODE_PROBLEMS = [
  "MODE_REQUIRED",
  "PACKAGE_REQUIRED",
  "PACKAGE_NOT_AVAILABLE",
  "TRIAL_DISABLED",
  "TRIAL_DAYS_INVALID",
  "DEMO_KIND_INVALID",
  "DEMO_HOURS_INVALID",
  "DEMO_LABEL_INVALID",
] as const;
export type CustomerProblem = (typeof CUSTOMER_PROBLEMS)[number];
export type ModeProblem = (typeof MODE_PROBLEMS)[number];

export interface RestaurantDraft {
  name: string | null;
  businessType: string | null;
  branchName: string | null;
  countryCode: string | null;
  currencyCode: string | null;
  timezone: string | null;
  defaultLocale: string | null;
  additionalLocales: string[];
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  websiteUrl: string | null;
}

export interface OwnerDraft {
  fullName: string | null;
  phone: string | null;
  email: string | null;
  facebookUrl: string | null;
  additionalContact: string | null;
}

export interface AcquisitionDraft {
  sourceType: string | null;
  referringRestaurantId: string | null;
  sourceName: string | null;
  sourcePlatform: string | null;
  sourceDetail: string | null;
  campaign: string | null;
  /** Kept on the case only (no column in the Restaurant's acquisition record). */
  adReference: string | null;
}

export interface OnboardingDetails {
  restaurant: RestaurantDraft;
  owner: OwnerDraft;
  acquisition: AcquisitionDraft | null;
  /** Onboarding V2: additional branches and operational settings (the primary branch stays in `restaurant`). */
  operations: OperationsDraft;
}

/** Opening hours as the Staff hours form submits them: HH:MM strings per weekday (0 = Sunday … 6 = Saturday). */
export interface OperationsHours {
  mode: "ALWAYS_OPEN" | "SCHEDULE";
  days: { day: number; intervals: { opens: string; closes: string }[] }[];
}
export interface OperationsBranch {
  /** Client-generated stable id of the draft row. */
  key: string;
  name: string | null;
  address: string | null;
  phone: string | null;
  /** null = the restaurant timezone. */
  timezone: string | null;
  /** null = always open. */
  hours: OperationsHours | null;
}
export interface OperationsOrdering {
  destination: "DASHBOARD" | "WHATSAPP" | null;
  pickupEnabled: boolean | null;
  deliveryEnabled: boolean | null;
  tableOrderingEnabled: boolean | null;
}
export interface OperationsDraft {
  branches: OperationsBranch[];
  primaryHours: OperationsHours | null;
  ordering: OperationsOrdering;
}
/** A PATCH of `details.operations`: branches / primaryHours are replaced as a whole, ordering is merged. */
export interface OperationsPatch {
  branches?: OperationsBranch[];
  primaryHours?: OperationsHours | null;
  ordering?: Partial<OperationsOrdering>;
}

export type OperationsProblemCode =
  | "OPS_BRANCH_LIMIT_EXCEEDED"
  | "OPS_BRANCH_NAME_INVALID"
  | "OPS_BRANCH_ADDRESS_TOO_LONG"
  | "OPS_BRANCH_PHONE_INVALID"
  | "OPS_BRANCH_TIMEZONE_INVALID"
  | "OPS_BRANCH_HOURS_INVALID"
  | "OPS_BRANCH_HOURS_SCHEDULE_EMPTY"
  | "OPS_PRIMARY_HOURS_INVALID"
  | "OPS_PRIMARY_HOURS_SCHEDULE_EMPTY"
  | "OPS_WHATSAPP_NUMBER_REQUIRED";
export interface OperationsProblem {
  code: OperationsProblemCode;
  /** The draft row's `key` for a per-branch problem. */
  branch?: string;
}

/** The server's ordering decision for the chosen package (authoritative; the console only displays it). */
export interface OrderingDecision {
  entitlements: { dashboard: boolean; whatsapp: boolean; table: boolean };
  whatsappNumber: "VALID" | "MISSING" | "INVALID";
  routing: "DASHBOARD" | "WHATSAPP" | "NONE";
  choiceAvailable: boolean;
  whatsappChoiceBlocked: boolean;
  switches: {
    whatsappOrderingEnabled: boolean;
    pickupEnabled: boolean | null;
    deliveryEnabled: boolean | null;
    tableOrderingEnabled: boolean | null;
  };
  effective: { whatsapp: boolean; dashboardOrders: boolean; pickup: boolean; delivery: boolean; table: boolean };
  warnings: ("WHATSAPP_NUMBER_MISSING" | "WHATSAPP_NUMBER_INVALID" | "NO_ORDER_DESTINATION")[];
}
export interface OperationsView {
  limits: { maxAdditionalBranches: number; source: "PLATFORM_CAP" };
  ordering: { state: "READY" | "PACKAGE_REQUIRED" | "PACKAGE_NOT_AVAILABLE"; decision: OrderingDecision | null };
}

export interface ModeConfig {
  /** Only ever the operator's explicit choice; the server never fills it from the trial default (PO 2026-11-22). */
  packageId: string | null;
  trialDays: number | null;
  demoKind: string | null;
  demoHours: number | null;
}

export interface AdminRef {
  id: string;
  displayName: string;
  email: string;
}

export interface OnboardingCaseSummary {
  id: string;
  status: OnboardingStatus;
  mode: OnboardingMode | null;
  revision: number;
  restaurantName: string | null;
  ownerEmail: string | null;
  leadId: string | null;
  completedSteps: string[];
  updatedBy: AdminRef | null;
  createdAt: string;
  updatedAt: string;
  /** Set when the case was removed from the active list (kept for history; restorable). */
  archivedAt: string | null;
  /** The server's removal decision for this row; enforced again by the remove action. */
  removal: RemovalSummary;
}

export interface MenuTranslation {
  locale: string;
  name: string;
  description?: string;
}

export interface MenuChoiceDraft {
  translations: MenuTranslation[];
  price: string;
}

export interface MenuModifierGroupDraft {
  translations: MenuTranslation[];
  minSelections: number;
  maxSelections: number;
  options: MenuChoiceDraft[];
}

/** A reference to an image, never a path: a staged upload of this case, or an approved food-library image at a revision. */
export type MenuImageRef =
  | { source: "STAGED"; imageId: string }
  | { source: "LIBRARY"; imageId: string; revision: number };

export interface MenuProductDraft extends MenuChoiceDraft {
  /** Draft-local identity: optional when writing, always present when read (the server derives it for older drafts). */
  key?: string;
  image?: MenuImageRef | null;
  variants: MenuChoiceDraft[];
  modifierGroups: MenuModifierGroupDraft[];
}

export interface MenuCategoryDraft {
  key?: string;
  image?: MenuImageRef | null;
  translations: MenuTranslation[];
  products: MenuProductDraft[];
}

export interface MenuDraft {
  key?: string;
  translations: MenuTranslation[];
  categories: MenuCategoryDraft[];
}

export interface OnboardingMenuDraft {
  menus: MenuDraft[];
}

export interface OnboardingDemoHistory {
  kind: "restaurant" | "cafe" | "sweets";
  label: string;
  packageName: string | null;
  createdAt: string;
  expiresAt: string;
  removedAt: string | null;
  purged: boolean;
}

export interface OnboardingBrandingAsset {
  present: boolean;
  contentType: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
  stagedAt: string | null;
  expiresAt: string | null;
  attached: boolean;
  /** The staged image expired before it was attached: upload it again or continue without it. */
  expired: boolean;
}
export type OnboardingBranding = Record<BrandingKind, OnboardingBrandingAsset>;
export type BrandingWarning = "ONBOARDING_BRANDING_LOGO_EXPIRED" | "ONBOARDING_BRANDING_COVER_EXPIRED";

export interface OnboardingHandoff {
  guestMenuUrl: string;
  staffLoginUrl: string;
}

export interface OnboardingCase {
  id: string;
  status: OnboardingStatus;
  mode: OnboardingMode | null;
  revision: number;
  details: OnboardingDetails;
  modeConfig: ModeConfig;
  completedSteps: OnboardingStep[];
  problems: { customer: CustomerProblem[]; mode: ModeProblem[]; menu: string[]; operations?: OperationsProblem[] };
  /** Onboarding V2: ordering preview and branch limits; null for a DEMO. */
  operations?: OperationsView | null;
  /** Staged logo / cover facts (never a path). */
  branding: OnboardingBranding;
  /** Non-blocking: an uploaded logo / cover expired before the restaurant was created. */
  brandingWarnings: BrandingWarning[];
  menuDraft: OnboardingMenuDraft | null;
  /** Non-blocking language notes for the draft (null when there is no draft). */
  menuLanguageNotes: { ignoredLocales: string[]; missingDefaultCount: number } | null;
  /** FAILED after the tenant exists but before the menu was published: only the draft menu may be repaired. */
  menuRecoverable: boolean;
  /** FAILED after the tenant exists because a logo / cover is unavailable: only those images may be replaced / omitted. */
  brandingRecoverable: boolean;
  /** FAILED after the menu was committed because a staged image is unavailable: replace or omit it, then retry. */
  menuImagesRecoverable: boolean;
  menuProvenance: "MANUAL" | "IMPORTED" | "LEGACY";
  importExpiresAt: string | null;
  importReviewed: boolean;
  importAttempts: number;
  importGrant: { status: "ACTIVE" | "EXPIRED" | "REVOKED" | "NONE"; expiresAt: string | null; attempts: number; maxAttempts: number };
  restaurantId?: string | null;
  provisioningKey: string | null;
  lastErrorCode: string | null;
  ownerPasswordRequired: boolean;
  deliveredAt: string | null;
  handoff: OnboardingHandoff | null;
  demoHistory: OnboardingDemoHistory | null;
  demoState: "ACTIVE" | "EXPIRED" | "PURGED" | null;
  demoExpiresAt: string | null;
  lead: {
    id: string;
    name: string;
    email: string;
    phone: string;
    kind: LeadKind;
    status: LeadStatus;
    packageName: string | null;
    createdAt: string;
  } | null;
  package: { id: string; name: string; nameEn: string; status: "ACTIVE" | "ARCHIVED" } | null;
  /** `defaultPackageId` is a recommendation for TRIAL only, never the case's package until the operator picks it. */
  trialSettings: { enabled: boolean; defaultDays: number; defaultPackageId: string | null };
  demoLimits: { minHours: number; maxHours: number; kinds: string[] };
  createdBy: AdminRef | null;
  updatedBy: AdminRef | null;
  assignedTo: AdminRef | null;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  archivedAt: string | null;
}

export interface OnboardingDuplicates {
  ownerEmailInUse: boolean;
  ownerRestaurants: { id: string; name: string; status: string }[];
  similarRestaurants: { id: string; name: string; status: string }[];
  otherOpenCases: { id: string; restaurantName: string | null; status: OnboardingStatus; updatedAt: string }[];
  matchingLeads: { id: string; name: string; status: string; createdAt: string }[];
}

export interface OnboardingCasePage {
  items: OnboardingCaseSummary[];
  page: number;
  pageSize: number;
  total: number;
}

const PAGE_SIZE = 20;
const path = (id: string) => `/onboarding-cases/${encodeURIComponent(id)}`;

export async function listOnboardingCases(input: {
  search: string;
  status: OnboardingStatus | "";
  page: number;
  /** `true`: only the cases removed from the active list. */
  archived?: boolean;
}): Promise<OnboardingCasePage> {
  const params = new URLSearchParams({ page: String(input.page), pageSize: String(PAGE_SIZE) });
  if (input.search.trim()) params.set("search", input.search.trim());
  if (input.status) params.set("status", input.status);
  if (input.archived) params.set("archived", "true");
  const body = await platformFetch<{ data: OnboardingCaseSummary[]; meta: { page: number; pageSize: number; total: number } }>(
    `/onboarding-cases?${params.toString()}`,
  );
  return { items: body.data, ...body.meta };
}

export const getOnboardingCase = (id: string) => platformFetch<{ data: OnboardingCase }>(path(id)).then((r) => r.data);

export const getOnboardingDuplicates = (id: string) =>
  platformFetch<{ data: OnboardingDuplicates }>(`${path(id)}/duplicates`).then((r) => r.data);

export const createOnboardingCase = (leadId?: string) =>
  platformFetch<{ data: OnboardingCase }>("/onboarding-cases", {
    method: "POST",
    body: leadId ? { leadId } : {},
  }).then((r) => r.data);

/**
 * Opens the onboarding case of a lead: creates it, or — when another operator already started one
 * (`409 ONBOARDING_LEAD_IN_PROGRESS`) — returns that case's id. Other errors are thrown.
 */
export async function openOnboardingForLead(leadId: string): Promise<string> {
  try {
    return (await createOnboardingCase(leadId)).id;
  } catch (caught) {
    if (caught instanceof ApiError && caught.code === "ONBOARDING_LEAD_IN_PROGRESS" && typeof caught.details.caseId === "string") {
      return caught.details.caseId;
    }
    throw caught;
  }
}

export interface OnboardingPatch {
  revision: number;
  details?: {
    restaurant?: Partial<RestaurantDraft>;
    owner?: Partial<OwnerDraft>;
    acquisition?: AcquisitionDraft | null;
    operations?: OperationsPatch;
  };
  modeConfig?: Partial<ModeConfig>;
  mode?: OnboardingMode | null;
  menuDraft?: OnboardingMenuDraft;
  /** Draft keys whose existing image the operator explicitly confirmed replacing in this save. */
  confirmImageReplacements?: string[];
}

export const updateOnboardingCase = (id: string, patch: OnboardingPatch) =>
  platformFetch<{ data: OnboardingCase }>(path(id), { method: "PATCH", body: patch }).then((r) => r.data);

export const submitOnboardingForReview = (id: string, revision: number) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/submit-for-review`, { method: "POST", body: { revision } }).then((r) => r.data);

export const cancelOnboardingCase = (id: string, revision: number, confirmNotDelivered = false) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/cancel`, {
    method: "POST",
    body: { revision, ...(confirmNotDelivered ? { confirmNotDelivered: true } : {}) },
  }).then((r) => r.data);

export interface RemovedOnboardingCase {
  id: string;
  status: OnboardingStatus;
  revision: number;
  archivedAt: string | null;
}

/**
 * Removes a case from the active list. `acknowledgedImpacts` are exactly the impacts the operator was shown and
 * confirmed; the server refuses (`409 ONBOARDING_REMOVE_CONFIRMATION_REQUIRED`) when it finds any other.
 */
export const removeOnboardingCase = (
  id: string,
  body: { revision: number; acknowledgedImpacts: RemovalImpact[]; confirmNotDelivered?: true },
) => platformFetch<{ data: RemovedOnboardingCase }>(`${path(id)}/remove`, { method: "POST", body }).then((r) => r.data);

export const restoreOnboardingCase = (id: string, revision: number) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/restore`, { method: "POST", body: { revision } }).then((r) => r.data);

export function importOnboardingMenu(id: string, revision: number, files: readonly File[]) {
  const body = new FormData();
  body.append("revision", String(revision));
  for (const file of files) body.append("file", file);
  return platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import`, { method: "POST", body }).then((r) => r.data);
}

export const grantOnboardingImport = (id: string, revision: number, reason: string) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import/grant`, { method: "POST", body: { revision, reason } }).then((r) => r.data);

export const revokeOnboardingImport = (id: string, revision: number, reason: string) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import/revoke`, { method: "POST", body: { revision, reason } }).then((r) => r.data);

export const recoverLegacyOnboardingMenu = (id: string, revision: number, reason: string) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import/recover-legacy`, { method: "POST", body: { revision, reason } }).then((r) => r.data);

export const reviewOnboardingMenu = (id: string, revision: number) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import/review`, { method: "POST", body: { revision } }).then((r) => r.data);

export const discardOnboardingImport = (id: string, revision: number) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/menu-import`, { method: "DELETE", body: { revision } }).then((r) => r.data);

export interface OnboardingProvisionInput {
  revision: number;
  provisioningKey: string;
  ownerPassword?: string;
}

type OnboardingProvisionResult = OnboardingCase & {
  /** Returned only by the request that first creates the demo. Never part of the case view. */
  demoLink?: string;
};

export const finishOnboardingCase = (id: string, route: "provision" | "retry", body: OnboardingProvisionInput) =>
  platformFetch<{ data: OnboardingProvisionResult }>(`${path(id)}/${route}`, { method: "POST", body }).then((r) => r.data);

export const deliverOnboardingCase = (id: string, revision: number) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/deliver`, { method: "POST", body: { revision } }).then((r) => r.data);

export function uploadOnboardingBranding(id: string, revision: number, kind: BrandingKind, file: File) {
  const body = new FormData();
  body.append("revision", String(revision));
  body.append("image", file);
  return platformFetch<{ data: OnboardingCase }>(`${path(id)}/branding/${kind}`, { method: "POST", body }).then((r) => r.data);
}

export const removeOnboardingBranding = (id: string, revision: number, kind: BrandingKind) =>
  platformFetch<{ data: OnboardingCase }>(`${path(id)}/branding/${kind}`, { method: "DELETE", body: { revision } }).then((r) => r.data);

/** The staged image bytes for the console preview: authenticated (session cookie), private, never a public URL. */
export async function fetchOnboardingBrandingPreview(id: string, kind: BrandingKind): Promise<Blob> {
  const response = await fetch(`${PLATFORM_API}${path(id)}/branding/${kind}/preview`, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new ApiError(response.status, await response.json().catch(() => null));
  return response.blob();
}
