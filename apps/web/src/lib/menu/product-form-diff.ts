import { toMinorUnits } from '../public-menu/money.ts';
import type {
  Product,
  ProductAvailability,
  ProductStatus,
} from './types';
import type { ProductDiscountInput, UpdateProductInput } from './api';

/**
 * Phase 6A-1: the Product editor's form model and the pure rules that turn "what the user changed since the product
 * was loaded" into the smallest safe set of writes. No React, no network.
 *
 * Why this exists: the editor used to resend every field on every Save and compare a stale form `availability` with
 * the fresh server value, so saving an unrelated field could silently revert a sold-out toggle made elsewhere. Now
 * the loaded (and later reconciled) server snapshot is the baseline, only fields the USER changed are written, and
 * availability is written only through its own endpoint and only when the user changed it.
 *
 * This narrows the overwrite window; it is NOT optimistic concurrency. Two people editing the SAME field still
 * last-write-wins until Phase 6B adds a real precondition.
 */

export interface ProductFormState {
  categoryId: string;
  name: string;
  description: string;
  status: ProductStatus;
  availability: ProductAvailability;
  basePrice: string;
  displayOrder: string;
  allowCustomerNotes: boolean;
  featured: boolean;
  /** Product Discounts V1: NONE = no discount configured. */
  discountMode: 'NONE' | 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountEnabled: boolean;
  discountValue: string;
  discountStartsOn: string;
  discountEndsOn: string;
}

export const EMPTY_FORM: ProductFormState = {
  categoryId: '',
  name: '',
  description: '',
  status: 'ACTIVE',
  availability: 'AVAILABLE',
  basePrice: '0.00',
  displayOrder: '0',
  allowCustomerNotes: false,
  featured: false,
  discountMode: 'NONE',
  discountEnabled: true,
  discountValue: '',
  discountStartsOn: '',
  discountEndsOn: '',
};

/** The form values of a server product (the editor's baseline). */
export function toFormState(product: Product): ProductFormState {
  return {
    categoryId: product.categoryId,
    name: product.translation.name,
    description: product.translation.description ?? '',
    status: product.status,
    availability: product.availability,
    basePrice: product.basePrice,
    displayOrder: String(product.displayOrder),
    allowCustomerNotes: product.allowCustomerNotes,
    featured: product.featured,
    discountMode: product.discount ? product.discount.type : 'NONE',
    discountEnabled: product.discount ? product.discount.enabled : true,
    discountValue: product.discount ? product.discount.value : '',
    discountStartsOn: product.discount?.startsOn ?? '',
    discountEndsOn: product.discount?.endsOn ?? '',
  };
}

/** The write shape for the form's discount section (`null` removes the discount). */
export function toDiscountInput(form: ProductFormState): ProductDiscountInput | null {
  if (form.discountMode === 'NONE') return null;
  return {
    enabled: form.discountEnabled,
    type: form.discountMode,
    value: form.discountValue.trim(),
    startsOn: form.discountStartsOn === '' ? null : form.discountStartsOn,
    endsOn: form.discountEndsOn === '' ? null : form.discountEndsOn,
  };
}

const DECIMAL = /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/;

/**
 * Two decimal strings denote the same amount (`"95.5"` and `"95.50"`). Exact BigInt minor units -- never `Number` /
 * `parseFloat` on money. A string that is not a plain decimal is compared literally (trimmed), so an invalid value
 * is never silently treated as unchanged.
 */
export function sameDecimal(a: string, b: string): boolean {
  const left = a.trim();
  const right = b.trim();
  if (DECIMAL.test(left) && DECIMAL.test(right)) return toMinorUnits(left) === toMinorUnits(right);
  return left === right;
}

function sameDiscount(baseline: ProductFormState, form: ProductFormState): boolean {
  if (baseline.discountMode !== form.discountMode) return false;
  if (form.discountMode === 'NONE') return true; // the other discount inputs are not part of "no discount"
  return (
    baseline.discountEnabled === form.discountEnabled &&
    sameDecimal(baseline.discountValue, form.discountValue) &&
    baseline.discountStartsOn === form.discountStartsOn &&
    baseline.discountEndsOn === form.discountEndsOn
  );
}

export type ProductWriteField =
  | 'categoryId'
  | 'name'
  | 'description'
  | 'status'
  | 'basePrice'
  | 'displayOrder'
  | 'allowCustomerNotes'
  | 'featured'
  | 'discount';

export interface ProductWritePlan {
  /** Only the fields the user changed, for the generic `PATCH` (empty = no generic write needed). */
  patch: UpdateProductInput;
  /** The fields in `patch`, in a stable order. */
  fields: ProductWriteField[];
  /** The availability the user explicitly chose, or `null` when the user did not change it. */
  availability: ProductAvailability | null;
}

/** What the generic write would send: only genuine changes against `baseline`. Does not validate. */
export function planProductWrite(baseline: ProductFormState, form: ProductFormState): ProductWritePlan {
  const patch: UpdateProductInput = {};
  const fields: ProductWriteField[] = [];

  if (form.categoryId !== baseline.categoryId) {
    patch.categoryId = form.categoryId;
    fields.push('categoryId');
  }
  if (form.name.trim() !== baseline.name.trim()) {
    patch.name = form.name;
    fields.push('name');
  }
  if (form.description.trim() !== baseline.description.trim()) {
    patch.description = form.description.trim() === '' ? null : form.description;
    fields.push('description');
  }
  if (form.status !== baseline.status) {
    patch.status = form.status;
    fields.push('status');
  }
  if (!sameDecimal(form.basePrice, baseline.basePrice)) {
    // The exact string the user typed: never reformatted, never passed through Number().
    patch.basePrice = form.basePrice;
    fields.push('basePrice');
  }
  if (Number(form.displayOrder) !== Number(baseline.displayOrder)) {
    patch.displayOrder = Number(form.displayOrder);
    fields.push('displayOrder');
  }
  if (form.allowCustomerNotes !== baseline.allowCustomerNotes) {
    patch.allowCustomerNotes = form.allowCustomerNotes;
    fields.push('allowCustomerNotes');
  }
  if (form.featured !== baseline.featured) {
    patch.featured = form.featured;
    fields.push('featured');
  }
  if (!sameDiscount(baseline, form)) {
    patch.discount = toDiscountInput(form);
    fields.push('discount');
  }

  return {
    patch,
    fields,
    availability: form.availability !== baseline.availability ? form.availability : null,
  };
}

/** True when the form differs from the baseline in anything the header Save would write. */
export function hasProductChanges(baseline: ProductFormState, form: ProductFormState): boolean {
  const plan = planProductWrite(baseline, form);
  return plan.fields.length > 0 || plan.availability !== null;
}

/**
 * Whether the discount needs the client-side validity check on Save: only when the discount, or the price it is
 * computed from, is part of this write. An untouched discount is not re-judged against an untouched price.
 */
export function discountNeedsValidation(plan: ProductWritePlan, form: ProductFormState): boolean {
  return form.discountMode !== 'NONE' && (plan.fields.includes('discount') || plan.fields.includes('basePrice'));
}

/**
 * Should the dedicated availability endpoint be called after the generic write?
 *
 * Only for an availability the user explicitly changed (`plan.availability`), and never when the server already holds
 * that value (`serverAvailability`: the fresh value from the generic write's response, when there was one). An
 * availability the user did NOT touch is never written, so a sold-out toggle made elsewhere since the editor loaded
 * is never reverted by saving an unrelated field.
 */
export function shouldWriteAvailability(
  plan: ProductWritePlan,
  serverAvailability: ProductAvailability | null,
): ProductAvailability | null {
  if (plan.availability === null) return null;
  if (serverAvailability !== null && serverAvailability === plan.availability) return null;
  return plan.availability;
}

/**
 * The size-derived price a save must keep over its own (possibly older) server answers, or `null` when the answers
 * stand.
 *
 * `atStart` is the price the Sizes section had confirmed when the save began, `latest` what it has confirmed at the
 * moment the save is applied. Only a price confirmed by a size write DURING the save is newer than the save's answers;
 * an unchanged snapshot (even an older one the user loaded, while someone else changed the Backend price) must never
 * override a fresh answer. Money is compared exactly, and the returned value is the sizes' own string, unchanged.
 */
export function sizePriceConfirmedDuring(atStart: string | null, latest: string | null): string | null {
  if (latest === null) return null; // no active sizes: the price is the Product's own
  if (atStart !== null && sameDecimal(atStart, latest)) return null;
  return latest;
}

export interface SaveOutcome {
  /** The server product returned by the generic write, or `null` when no generic write was needed. */
  updated: Product | null;
  /** The availability the user asked for and the write result: `confirmed` is what the server holds now. */
  availability: { requested: ProductAvailability | null; written: ProductAvailability | null; failed: boolean };
}

export interface Reconciled {
  /** The new authoritative snapshot: server values for everything the server confirmed. */
  baseline: ProductFormState;
  /** What the form shows next: the baseline, except fields the user asked for that the server did not confirm. */
  form: ProductFormState;
  /** The server's availability differs from what the editor loaded and the user did not change it. */
  availabilityChangedElsewhere: boolean;
}

/**
 * After a save attempt: adopt every server-confirmed value as the new baseline and keep (still dirty) whatever the
 * server did not confirm. Today that is only an availability write that failed; every other changed field is either
 * confirmed by the generic write's response or was never written.
 */
export function reconcileAfterSave(
  previousBaseline: ProductFormState,
  form: ProductFormState,
  outcome: SaveOutcome,
): Reconciled {
  const { updated, availability } = outcome;
  const serverAvailability = availability.written ?? updated?.availability ?? previousBaseline.availability;

  const baseline: ProductFormState = updated
    ? { ...toFormState(updated), availability: serverAvailability }
    : { ...previousBaseline, availability: serverAvailability };

  // An availability the user asked for and the server did not take stays in the form (and so stays dirty).
  const keepRequested = availability.failed && availability.requested !== null;
  const next: ProductFormState = updated ? { ...baseline } : { ...form, availability: serverAvailability };
  if (keepRequested) next.availability = availability.requested as ProductAvailability;

  return {
    baseline,
    form: next,
    availabilityChangedElsewhere:
      availability.requested === null && serverAvailability !== previousBaseline.availability,
  };
}
