import type { BranchItem } from '../branches/types';
import type { ConnectionView } from '../whatsapp-tracking/api';

/**
 * Unified WhatsApp management (design: docs/05-future-proposals/WHATSAPP_MANAGEMENT_AND_MULTI_NUMBER_DESIGN.md).
 * Pure view-model rules over EXISTING API data only. Two ideas are kept apart on purpose:
 *  - ROUTING: which number a Branch's WhatsApp orders open (Branch override, else the Restaurant primary number).
 *  - VERIFIED TRACKING: the Platform received the Guest's signed order message on a linked device. Today that exists
 *    for the primary number only; a number that merely EQUALS the primary number is never "verified" by equality.
 */

/** Digits only, so two numbers compare whatever their formatting (null = no number). */
export function digitsOf(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

/** Two numbers are the same number when their digits are (formatting never matters). Empty never matches anything. */
export function sameNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = digitsOf(a);
  return left !== '' && left === digitsOf(b);
}

export type ConnectionRead =
  | { state: 'loading' }
  /** A pairing write is in flight: every earlier answer is uncertain until it settles. */
  | { state: 'pending' }
  /** The Backend refused the read (permission or scope changed): nothing may be shown about the connection. */
  | { state: 'denied' }
  | { state: 'failed' }
  | { state: 'ok'; connection: ConnectionView };

/** A visible screen re-reads the connection when no read (its own or the pairing card's) answered within this window. */
export const CONNECTION_POLL_MS = 30_000;

/**
 * Bounded polling: never while hidden, never while a read or a pairing write already owns the status, never after the
 * Backend refused the read, and never when another consumer's read already answered recently (no duplicate requests).
 */
export function connectionPollDue(input: {
  visible: boolean;
  now: number;
  lastResultAt: number;
  readState: ConnectionRead['state'];
}): boolean {
  if (!input.visible) return false;
  if (input.readState === 'loading' || input.readState === 'pending' || input.readState === 'denied') return false;
  return input.now - input.lastResultAt >= CONNECTION_POLL_MS;
}

export type PrimaryStatus =
  | 'LOADING'
  /** A pairing request is running: the connection is neither verified nor known to be lost until it settles. */
  | 'PAIRING'
  /** The saved number and the Branch list disagree (changed elsewhere): nothing is called verified until reloaded. */
  | 'STALE'
  /** The Platform package does not include WhatsApp ordering. */
  | 'NOT_ENTITLED'
  | 'NO_NUMBER'
  /** The Restaurant switch (Settings > Ordering) is off: nothing routes to WhatsApp. */
  | 'ORDERING_OFF'
  /** The member may not read the connection (it needs Restaurant-wide scope and settings access). */
  | 'NOT_VISIBLE'
  /** The Platform's provider settings are absent: tracking is unavailable, ordinary WhatsApp ordering still works. */
  | 'NOT_CONFIGURED'
  /** The connection status could not be read now (provider or request failure). Never shown as "not linked". */
  | 'UNAVAILABLE'
  | 'NOT_LINKED'
  /** A device is connected, but its number is not the current primary number (or the Backend did not name one). */
  | 'NUMBER_MISMATCH'
  | 'VERIFIED';

export function derivePrimaryStatus(input: {
  entitled: boolean;
  primaryNumber: string | null;
  orderingEnabled: boolean;
  canReadConnection: boolean;
  read: ConnectionRead;
  /** The Branch list (authoritative, fresh) names a different primary number than this page holds. */
  numberConflict?: boolean;
}): PrimaryStatus {
  if (!input.entitled) return 'NOT_ENTITLED';
  if (input.numberConflict) return 'STALE';
  if (!input.primaryNumber) return 'NO_NUMBER';
  if (!input.orderingEnabled) return 'ORDERING_OFF';
  if (!input.canReadConnection) return 'NOT_VISIBLE';
  if (input.read.state === 'loading') return 'LOADING';
  if (input.read.state === 'pending') return 'PAIRING';
  if (input.read.state === 'denied') return 'NOT_VISIBLE';
  if (input.read.state === 'failed') return 'UNAVAILABLE';
  const { connection } = input.read;
  if (connection.state === 'NOT_CONFIGURED') return 'NOT_CONFIGURED';
  if (connection.state === 'UNAVAILABLE') return 'UNAVAILABLE';
  if (connection.connected && connection.state === 'CONNECTED') {
    // The Backend's own live check says a device is open. It is "verified" only for THIS number: the number the answer
    // names must be the current primary number. An answer for another (earlier, or somebody else's) number, or one that
    // names no number at all, never verifies the number on screen.
    return sameNumber(connection.number, input.primaryNumber) ? 'VERIFIED' : 'NUMBER_MISMATCH';
  }
  return 'NOT_LINKED';
}

export type RoutingKind = 'INHERITED' | 'CUSTOM' | 'CUSTOM_SAME' | 'NONE';

export type TrackingKind =
  /** Same digits as the primary number AND the primary connection is currently verified. */
  | 'VERIFIED'
  /** Same digits as the primary number, but the primary connection is not (currently) verified. */
  | 'SAME_NUMBER_NOT_VERIFIED'
  /** A distinct number: orders are routed there, but no connection exists for it (until multi-number tracking). */
  | 'ROUTING_ONLY'
  | 'NO_DESTINATION'
  /** The Branch list is not current (a reload is running or failed): nothing about this Branch is asserted. */
  | 'STALE';

export interface BranchWhatsappRow {
  id: string;
  name: string;
  active: boolean;
  effectiveNumber: string | null;
  /** The Branch's own number, null when it inherits. */
  override: string | null;
  routing: RoutingKind;
  tracking: TrackingKind;
}

export function routingKind(branch: BranchItem): RoutingKind {
  const routing = branch.whatsappRouting;
  if (routing.source === 'NONE' || !routing.effectiveNumber) return 'NONE';
  if (routing.source === 'RESTAURANT') return 'INHERITED';
  return routing.matchesRestaurantNumber ? 'CUSTOM_SAME' : 'CUSTOM';
}

export function trackingKind(
  branch: BranchItem,
  primaryNumber: string | null,
  primary: PrimaryStatus,
): TrackingKind {
  const effective = branch.whatsappRouting.effectiveNumber;
  if (!effective) return 'NO_DESTINATION';
  // Equality of digits decides ONLY which number is meant; whether it is verified is the connection's answer.
  const sameAsPrimary = primaryNumber !== null && digitsOf(effective) === digitsOf(primaryNumber);
  if (!sameAsPrimary) return 'ROUTING_ONLY';
  return primary === 'VERIFIED' ? 'VERIFIED' : 'SAME_NUMBER_NOT_VERIFIED';
}

/**
 * Every Branch answer carries the Restaurant number it was resolved against. When that differs from the number this
 * page holds, either the list or the page is out of date (the primary number changed here or elsewhere).
 */
export function branchListDisagrees(branches: readonly BranchItem[], primaryNumber: string | null): boolean {
  return branches.some((branch) => digitsOf(branch.whatsappRouting.restaurantNumber) !== digitsOf(primaryNumber));
}

export function deriveBranchRows(
  branches: readonly BranchItem[],
  primaryNumber: string | null,
  primary: PrimaryStatus,
  fresh = true,
): BranchWhatsappRow[] {
  return branches.map((branch) => ({
    id: branch.id,
    name: branch.name,
    active: branch.status === 'ACTIVE',
    effectiveNumber: branch.whatsappRouting.effectiveNumber,
    override: branch.whatsappNumber,
    routing: routingKind(branch),
    tracking: fresh ? trackingKind(branch, primaryNumber, primary) : 'STALE',
  }));
}

/** Branches that currently inherit the primary number (they follow it when it changes). */
export function inheritingCount(rows: readonly BranchWhatsappRow[]): number {
  return rows.filter((row) => row.routing === 'INHERITED').length;
}

/** Distinct Branch numbers: routed but untracked. */
export function routingOnlyCount(rows: readonly BranchWhatsappRow[]): number {
  return rows.filter((row) => row.tracking === 'ROUTING_ONLY').length;
}

/**
 * The effective destination a Branch would have after saving `nextOverride` (DEC-078 resolution: Branch number, else
 * the primary number). `undefined` = the override is not yet known to be valid.
 */
export function nextEffectiveNumber(nextOverride: string | null, primaryNumber: string | null): string | null {
  return nextOverride !== null && nextOverride !== '' ? nextOverride : primaryNumber;
}

/** DEC-078: a save that changes (or clears) the effective destination needs the explicit pair confirmation. */
export function destinationChanges(current: string | null, next: string | null): boolean {
  return digitsOf(current) !== digitsOf(next);
}
