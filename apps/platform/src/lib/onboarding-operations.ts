/**
 * Pure helpers of the onboarding "Branches & operations" step: the draft rows (add / edit / remove, hours editing),
 * which problems belong to which branch, and which explanation a server ordering decision calls for.
 *
 * The rules themselves (hours validity, limits, ordering routing) stay on the server; this file only shapes the
 * draft the console sends and picks wording. It must never re-implement `effectiveOrdering`: the explanation reads
 * the server's `OrderingDecision` and nothing else.
 */
import type {
  OperationsBranch,
  OperationsDraft,
  OperationsHours,
  OperationsPatch,
  OperationsProblem,
  OrderingDecision,
} from "./api/onboarding";

/** Mirrors the server caps (`parseSchedule`: 4 intervals a day; weekdays 0–6). */
export const MAX_INTERVALS_PER_DAY = 4;
export const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6] as const;
/** The server's key rule for a draft row: 1–40 letters, digits, `-` or `_`. */
export const BRANCH_KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

const DEFAULT_OPENS = "09:00";
const DEFAULT_CLOSES = "23:00";

export const newBranchKey = (uuid: () => string = () => crypto.randomUUID()): string => `b-${uuid()}`.slice(0, 40);

export const emptyBranch = (key: string): OperationsBranch => ({
  key,
  name: null,
  address: null,
  phone: null,
  timezone: null,
  hours: null,
});

export const canAddBranch = (count: number, limit: number): boolean => count < limit;

export function addBranch(branches: readonly OperationsBranch[], key: string, limit: number): OperationsBranch[] {
  return canAddBranch(branches.length, limit) ? [...branches, emptyBranch(key)] : [...branches];
}

export const updateBranch = (
  branches: readonly OperationsBranch[],
  key: string,
  patch: Partial<Omit<OperationsBranch, "key">>,
): OperationsBranch[] => branches.map((branch) => (branch.key === key ? { ...branch, ...patch } : branch));

export const removeBranch = (branches: readonly OperationsBranch[], key: string): OperationsBranch[] =>
  branches.filter((branch) => branch.key !== key);

/** Problem codes of one branch row, in server order. */
export const branchProblemCodes = (problems: readonly OperationsProblem[], key: string): OperationsProblem["code"][] =>
  problems.filter((problem) => problem.branch === key).map((problem) => problem.code);

/** Problems that belong to no row (the branch limit, the primary hours, the ordering choice). */
export const generalProblemCodes = (problems: readonly OperationsProblem[]): OperationsProblem["code"][] =>
  problems.filter((problem) => problem.branch === undefined).map((problem) => problem.code);

// ---------------------------------------------------------------- hours

const emptyDays = () => WEEKDAYS.map((day) => ({ day, intervals: [] as { opens: string; closes: string }[] }));

/** A schedule to start from when the operator switches to "set hours": every day 09:00–23:00, edited from there. */
export const defaultSchedule = (): OperationsHours => ({
  mode: "SCHEDULE",
  days: WEEKDAYS.map((day) => ({ day, intervals: [{ opens: DEFAULT_OPENS, closes: DEFAULT_CLOSES }] })),
});

/** Seven days in weekday order, whatever the draft holds (a day missing from the list has no intervals). */
export const normalizedDays = (hours: OperationsHours | null): OperationsHours["days"] =>
  emptyDays().map((blank) => hours?.days.find((entry) => entry.day === blank.day) ?? blank);

/** ALWAYS_OPEN is the default of a branch, so it is stored as "no hours" (null). */
export function withHoursMode(hours: OperationsHours | null, mode: OperationsHours["mode"]): OperationsHours | null {
  if (mode === "ALWAYS_OPEN") return null;
  return hours && hours.mode === "SCHEDULE" ? hours : defaultSchedule();
}

function mapDay(
  hours: OperationsHours,
  day: number,
  change: (intervals: { opens: string; closes: string }[]) => { opens: string; closes: string }[],
): OperationsHours {
  return {
    mode: "SCHEDULE",
    days: normalizedDays(hours).map((entry) => (entry.day === day ? { day, intervals: change(entry.intervals) } : entry)),
  };
}

export const setInterval = (
  hours: OperationsHours,
  day: number,
  index: number,
  field: "opens" | "closes",
  value: string,
): OperationsHours =>
  mapDay(hours, day, (intervals) => intervals.map((interval, i) => (i === index ? { ...interval, [field]: value } : interval)));

export const addInterval = (hours: OperationsHours, day: number): OperationsHours =>
  mapDay(hours, day, (intervals) =>
    intervals.length >= MAX_INTERVALS_PER_DAY ? intervals : [...intervals, { opens: DEFAULT_OPENS, closes: DEFAULT_CLOSES }],
  );

export const removeInterval = (hours: OperationsHours, day: number, index: number): OperationsHours =>
  mapDay(hours, day, (intervals) => intervals.filter((_, i) => i !== index));

/** Copies one day's intervals onto every other day. */
export function copyDayToAll(hours: OperationsHours, day: number): OperationsHours {
  const source = normalizedDays(hours).find((entry) => entry.day === day)?.intervals ?? [];
  return {
    mode: "SCHEDULE",
    days: WEEKDAYS.map((d) => ({ day: d, intervals: source.map((interval) => ({ ...interval })) })),
  };
}

// ---------------------------------------------------------------- ordering explanation

export type PickupDeliveryNote =
  | "dashboardOnly"
  | "whatsappOnly"
  | "combinedDashboard"
  | "combinedWhatsapp"
  | "combinedNoNumber"
  | "whatsappNoNumber"
  | "none";
export type TableNote = "on" | "off" | "notIncluded";

export interface OrderingExplanation {
  pickupDelivery: PickupDeliveryNote;
  table: TableNote;
  /** The WhatsApp number is needed (the package allows WhatsApp ordering) but missing or invalid. */
  numberProblem: "MISSING" | "INVALID" | null;
}

/** Which sentence explains a server decision. Reads the decision only; never recomputes routing. */
export function explainOrdering(decision: OrderingDecision): OrderingExplanation {
  const { entitlements, routing, choiceAvailable } = decision;
  let pickupDelivery: PickupDeliveryNote;
  if (routing === "WHATSAPP") pickupDelivery = entitlements.dashboard ? "combinedWhatsapp" : "whatsappOnly";
  else if (routing === "DASHBOARD") {
    pickupDelivery = choiceAvailable ? "combinedDashboard" : entitlements.whatsapp ? "combinedNoNumber" : "dashboardOnly";
  } else pickupDelivery = entitlements.whatsapp ? "whatsappNoNumber" : "none";
  return {
    pickupDelivery,
    table: !entitlements.table ? "notIncluded" : decision.effective.table ? "on" : "off",
    numberProblem: entitlements.whatsapp && decision.whatsappNumber !== "VALID" ? decision.whatsappNumber : null,
  };
}

// ---------------------------------------------------------------- autosave patches

/** `later` wins over `earlier`: branches / primaryHours are replaced as a whole, ordering is merged key by key. */
export function mergeOperationsPatch(earlier: OperationsPatch | undefined, later: OperationsPatch | undefined): OperationsPatch | undefined {
  if (!earlier) return later;
  if (!later) return earlier;
  const merged: OperationsPatch = { ...earlier, ...later };
  if (earlier.ordering || later.ordering) merged.ordering = { ...earlier.ordering, ...later.ordering };
  return merged;
}

/** The draft as it will be once `patch` is saved (the same replace / merge rules the server applies). */
export function applyOperationsPatch(draft: OperationsDraft, patch: OperationsPatch): OperationsDraft {
  return {
    branches: patch.branches ?? draft.branches,
    primaryHours: patch.primaryHours !== undefined ? patch.primaryHours : draft.primaryHours,
    ordering: { ...draft.ordering, ...patch.ordering },
  };
}
