// Spec 025: who is Pro. Pure rules — a store event or an owner grant in, an entitlement out — kept apart from the
// stores and the routes so every state change can be tested without a database. See data-model.md.

export type Plan = 'yearly' | 'monthly' | 'owner';
export type Status = 'trial' | 'active' | 'grace' | 'expired';
export type Source = 'store' | 'owner';

/** One account can hold one row per source: what the store says and what the owner granted. */
export interface Entitlement {
  userId: string;
  source: Source;
  plan: Plan;
  status: Status;
  /** When this run of Pro began (kept across trial → paid → renewals). */
  since: Date;
  /** End of the paid or trial period; null for an owner grant without an end. */
  expiresAt: Date | null;
  willRenew: boolean;
  /** The owner's note on a grant or revoke. */
  reason: string | null;
  /** For a store row: the time of the last event folded in (an older event never overwrites it). */
  updatedAt: Date;
}

export type StoreEventType =
  | 'trial_started'
  | 'purchase'
  | 'renewal'
  | 'cancellation'
  | 'uncancellation'
  | 'billing_issue'
  | 'expiration'
  | 'refund'
  | 'refund_reversed'
  | 'extension'
  | 'transfer'
  | 'other';

/** What the subscription service reported (RevenueCat webhook), already normalised. */
export interface StoreEvent {
  eventId: string;
  /** The resolved account; null when the id the store knew is not ours. */
  userId: string | null;
  type: StoreEventType;
  plan: 'yearly' | 'monthly' | null;
  priceMicros: number | null;
  currency: string | null;
  priceUsdMicros: number | null;
  isTrial: boolean;
  occurredAt: Date;
  expiresAt: Date | null;
  /** A purchase made by a licence tester: it unlocks Pro like any other but is left out of the revenue numbers. */
  sandbox: boolean;
}

const LIVE: readonly Status[] = ['trial', 'active', 'grace'];

const live = (e: Entitlement, now: Date): boolean => LIVE.includes(e.status) && (e.expiresAt === null || e.expiresAt.getTime() > now.getTime());

/** True when any of the account's rows is a live trial, subscription, grace period or owner grant. */
export function isPro(rows: readonly Entitlement[], now: Date): boolean {
  return rows.some((r) => live(r, now));
}

/**
 * Folds one store event into the account's store row. Returns the new row, the same row when the event changes
 * nothing, or null when there is nothing to store (an event of another account, or one that says nothing).
 */
export function foldStoreEvent(current: Entitlement | null, e: StoreEvent): Entitlement | null {
  if (!e.userId) return null;
  if (current && e.occurredAt.getTime() < current.updatedAt.getTime()) return current;

  const keep = current && current.status !== 'expired';
  const base = {
    userId: e.userId,
    source: 'store' as const,
    plan: (e.plan ?? (current && current.plan !== 'owner' ? current.plan : 'monthly')) as Plan,
    updatedAt: e.occurredAt,
    reason: null,
  };
  const since = keep ? current.since : e.occurredAt;

  switch (e.type) {
    case 'trial_started':
      return { ...base, status: 'trial', since: e.occurredAt, expiresAt: e.expiresAt, willRenew: true };
    case 'purchase':
    case 'renewal':
    case 'refund_reversed':
      return { ...base, status: 'active', since, expiresAt: e.expiresAt ?? current?.expiresAt ?? null, willRenew: true };
    case 'cancellation':
      return {
        ...base,
        plan: current?.plan ?? base.plan,
        status: current?.status ?? 'active',
        since: current?.since ?? e.occurredAt,
        expiresAt: e.expiresAt ?? current?.expiresAt ?? null,
        willRenew: false,
      };
    case 'uncancellation':
      return current ? { ...current, willRenew: true, updatedAt: e.occurredAt } : null;
    case 'extension':
      return current
        ? { ...current, status: current.status === 'expired' ? 'active' : current.status, expiresAt: e.expiresAt ?? current.expiresAt, updatedAt: e.occurredAt }
        : null;
    case 'billing_issue':
      return { ...base, plan: current?.plan ?? base.plan, status: 'grace', since: current?.since ?? e.occurredAt, expiresAt: e.expiresAt ?? current?.expiresAt ?? null, willRenew: current?.willRenew ?? true };
    case 'expiration':
    case 'refund':
      return { ...base, plan: current?.plan ?? base.plan, status: 'expired', since: current?.since ?? e.occurredAt, expiresAt: e.occurredAt, willRenew: false };
    default:
      return current;
  }
}

/** A Pro grant by the owner (testers, beta users, gifts). `until` null = no end. */
export function grantByOwner(input: { userId: string; reason: string; until: Date | null; now: Date }): Entitlement {
  return { userId: input.userId, source: 'owner', plan: 'owner', status: 'active', since: input.now, expiresAt: input.until, willRenew: false, reason: input.reason, updatedAt: input.now };
}

/** Ends an owner grant; the reason of the grant is kept next to the reason of the revoke. */
export function revokeByOwner(grant: Entitlement, reason: string, now: Date): Entitlement {
  return { ...grant, status: 'expired', expiresAt: now, reason: [grant.reason, `revoked: ${reason}`].filter(Boolean).join(' · '), updatedAt: now };
}

export interface EntitlementView {
  pro: boolean;
  status: 'none' | Status;
  plan: Plan | null;
  expiresAt: Date | null;
  willRenew: boolean;
}

/** What `GET /api/entitlement` reports: the row that makes the account Pro (store before owner), else the latest ended one. */
export function viewOf(rows: readonly Entitlement[], now: Date): EntitlementView {
  if (rows.length === 0) return { pro: false, status: 'none', plan: null, expiresAt: null, willRenew: false };
  const liveRows = rows.filter((r) => live(r, now));
  const pool = liveRows.length > 0 ? liveRows : rows;
  const best = [...pool].sort((a, b) => (a.source === b.source ? b.updatedAt.getTime() - a.updatedAt.getTime() : a.source === 'store' ? -1 : 1))[0];
  const pro = liveRows.length > 0;
  return { pro, status: pro ? best.status : 'expired', plan: best.plan, expiresAt: best.expiresAt, willRenew: pro && best.willRenew };
}

const later = (a: Date | null, b: Date | null): Date | null => (a === null || b === null ? null : a.getTime() >= b.getTime() ? a : b);

/** Two rows of one source for accounts being merged: the one that lasts longer wins (no end lasts longest). */
export function mergeEntitlements(a: Entitlement, b: Entitlement): Entitlement {
  const end = later(a.expiresAt, b.expiresAt);
  const winner = a.expiresAt === null ? a : b.expiresAt === null ? b : a.expiresAt.getTime() >= b.expiresAt.getTime() ? a : b;
  const since = a.since.getTime() <= b.since.getTime() ? a.since : b.since;
  return { ...winner, since, expiresAt: end };
}
