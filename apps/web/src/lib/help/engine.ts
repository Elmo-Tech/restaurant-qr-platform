import type { MessageKey } from '../i18n/messages';
import { destinationAvailability, destinationHref, destinationLabel } from './destinations.ts';
import { NEEDS } from './needs.ts';
import { HELP_CATEGORY_IDS, isRestaurantOperational } from './types.ts';
import type {
  HelpCategoryId,
  HelpContext,
  HelpDestinationId,
  HelpFaqEntry,
  HelpLocale,
  HelpNote,
  HelpUnavailableReason,
  Localized,
} from './types.ts';

/**
 * Turns a curated entry into what this user sees: the answer text in the UI language, the buttons they may use,
 * and honest notes about what their permissions, Branch scope, package and current settings change. Pure.
 */

export interface ResolvedAction {
  destination: HelpDestinationId;
  href: string;
  label: string;
  /** `true` when `label` is the page's own name (the button then reads "Go to <page>"), `false` for a custom label. */
  isPageName: boolean;
}

export interface ResolvedNote {
  tone: HelpNote['tone'];
  text: string;
}

export interface ResolvedAnswer {
  entryId: string;
  category: HelpCategoryId;
  question: string;
  paragraphs: string[];
  notes: ResolvedNote[];
  /** Only pages this user can open: a link is never offered to a page the user would be refused. */
  actions: ResolvedAction[];
  /** Pages that would answer the question but this user cannot open, with the plain reason. */
  unavailable: { destination: HelpDestinationId; text: string }[];
  followUpIds: string[];
}

const pick = (text: Localized, locale: HelpLocale): string => text[locale];

const UNAVAILABLE_TEXT: Record<HelpUnavailableReason, (page: string, locale: HelpLocale) => string> = {
  permission: (page, locale) =>
    locale === 'ar'
      ? `${page}: غير متاحة بصلاحيات حسابك.`
      : `${page}: not available with your account's permissions.`,
  package: (page, locale) =>
    locale === 'ar' ? `${page}: غير مشمولة في باقتك.` : `${page}: not included in your package.`,
  branchScope: (page, locale) =>
    locale === 'ar'
      ? `${page}: تحتاج الوصول إلى كل الفروع، وحسابك مقيّد بفروع محددة.`
      : `${page}: needs access to all branches, and your account is limited to specific branches.`,
  demo: (page, locale) =>
    locale === 'ar'
      ? `${page}: غير متاحة في المطعم التجريبي.`
      : `${page}: not available in a demo restaurant.`,
  // Never listed page by page: the answer carries one note that says it once (see `restaurantStatusNote`).
  restaurantStatus: (page, locale) =>
    locale === 'ar' ? `${page}: مغلقة لأن المطعم غير قيد التشغيل.` : `${page}: closed because the restaurant is not operational.`,
};

/**
 * The actual restriction of a Restaurant that is INACTIVE or SUSPENDED: its pages answer "not operational" for every
 * permission and package, so this replaces the permission / package / settings notes (they would point at things the
 * user could fix but that would not open anything).
 */
export function restaurantStatusNote(status: 'INACTIVE' | 'SUSPENDED' | string, locale: HelpLocale): string {
  const suspended = status === 'SUSPENDED';
  return locale === 'ar'
    ? `هذا المطعم ${suspended ? 'موقوف' : 'غير مفعّل'} حاليًا وغير قيد التشغيل، لذلك صفحاته مغلقة أمام الموظفين ما عدا لوحة التحكم وصفحة حسابك. تواصل مع مالك المطعم لمعرفة التفاصيل.`
    : `This restaurant is currently ${suspended ? 'suspended' : 'inactive'} and not operational, so its pages are closed to staff except the Dashboard and your account. Contact your Restaurant owner for details.`;
}

export function resolveAnswer(
  entry: HelpFaqEntry,
  context: HelpContext,
  restaurantId: string,
  pageName: (key: MessageKey) => string,
): ResolvedAnswer {
  const { locale, access } = context;
  const operational = isRestaurantOperational(access);
  const notes: ResolvedNote[] = [];
  const explainedReasons = new Set<HelpUnavailableReason>();

  if (!operational) {
    // The status is the real restriction: say it once, and do not add notes about permissions, Branch scope, the
    // package or settings that would suggest a change which would not open anything.
    notes.push({ tone: 'warning', text: restaurantStatusNote(access.restaurantStatus, locale) });
    explainedReasons.add('restaurantStatus');
  } else {
    // Package gaps first (they decide whether the feature exists at all), then permission / Branch scope gaps.
    const unmet = (entry.needs ?? [])
      .map((need) => ({ need, reason: NEEDS[need].unmet(access) }))
      .filter((item): item is { need: (typeof item)['need']; reason: HelpUnavailableReason } => item.reason !== null)
      .sort((a, b) => Number(b.reason === 'package') - Number(a.reason === 'package'));
    for (const { need, reason } of unmet) {
      const text = NEEDS[need].text[reason];
      if (!text) continue;
      explainedReasons.add(reason);
      notes.push({ tone: 'warning', text: pick(text, locale) });
    }
    for (const note of entry.notes?.(context) ?? []) notes.push({ tone: note.tone, text: pick(note.text, locale) });
  }

  const actions: ResolvedAction[] = [];
  const unavailable: ResolvedAnswer['unavailable'] = [];
  for (const action of entry.actions ?? []) {
    const availability = destinationAvailability(action.destination, access);
    const label = action.label ? pick(action.label, locale) : pageName(destinationLabel(action.destination));
    if (availability.available) {
      actions.push({
        destination: action.destination,
        href: destinationHref(action.destination, restaurantId),
        label,
        isPageName: !action.label,
      });
    } else if (!explainedReasons.has(availability.reason)) {
      // Said once: when a note above already gives this reason, the page is not listed again.
      unavailable.push({
        destination: action.destination,
        text: UNAVAILABLE_TEXT[availability.reason](pageName(destinationLabel(action.destination)), locale),
      });
    }
  }

  return {
    entryId: entry.id,
    category: entry.category,
    question: pick(entry.question, locale),
    paragraphs: entry.answer.map((paragraph) => pick(paragraph, locale)),
    notes,
    actions,
    unavailable,
    followUpIds: [...(entry.followUps ?? [])],
  };
}

/**
 * `true` when the entry has no page to open, or its PRIMARY page (the first action) is one this user can open.
 * Used only to order suggestions: an explanation the user cannot act on is still shown when asked for.
 */
function isActionable(entry: HelpFaqEntry, context: HelpContext): boolean {
  const primary = entry.actions?.[0];
  return primary === undefined || destinationAvailability(primary.destination, context.access).available;
}

/**
 * The first questions offered. Ranked by the page the user is on (its categories first), actionable ones before
 * explanations the user cannot act on, then the curated order. Deterministic.
 */
export function suggestedQuestions(
  entries: readonly HelpFaqEntry[],
  context: HelpContext,
  limit = 4,
): HelpFaqEntry[] {
  const topics = context.page.topics;
  const scored = entries.map((entry, order) => {
    const topicIndex = topics.indexOf(entry.category);
    const starterHere = (entry.starterFor ?? []).some((topic) => topics.includes(topic));
    const starterAnywhere = (entry.starterFor ?? []).length > 0;
    const rank =
      (isActionable(entry, context) ? 0 : 100) +
      (starterHere ? 0 : starterAnywhere ? 30 : 60) +
      (topicIndex >= 0 ? topicIndex * 5 : HELP_CATEGORY_IDS.indexOf(entry.category));
    return { entry, order, rank };
  });
  scored.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.entry);
}

/** The entries of a category, in curated order, actionable first. */
export function entriesOfCategory(
  entries: readonly HelpFaqEntry[],
  category: HelpCategoryId,
  context: HelpContext,
): HelpFaqEntry[] {
  return entries
    .map((entry, order) => ({ entry, order }))
    .filter((item) => item.entry.category === category)
    .sort(
      (a, b) =>
        Number(!isActionable(a.entry, context)) - Number(!isActionable(b.entry, context)) || a.order - b.order,
    )
    .map((item) => item.entry);
}
