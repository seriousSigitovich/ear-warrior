// The Payments section of /admin/analytics (spec 025, US5). Pure: the report query hands over the paywall events
// the app sent and the rows the store reported (RevenueCat webhook), this folds them into counts per step, rates
// between steps, trial conversion and revenue. Tested without a database.
import type { StoreEvent, StoreEventType } from '../billing/entitlement.js';

export const PAYWALL_EVENTS = ['paywall_shown', 'paywall_dismissed', 'plan_selected', 'purchase_started', 'purchase_failed'] as const;
export type PaywallEventName = (typeof PAYWALL_EVENTS)[number];

/** One paywall event from app_events, with the props the page reads. Unknown reasons are kept: the app may be newer than this page. */
export interface PaywallEvent {
  name: PaywallEventName;
  deviceId: string;
  occurredAt: Date;
  /** `paywall_shown` / `paywall_dismissed`: why the paywall opened. */
  reason: string | null;
  /** `plan_selected` / `purchase_*`: `yearly` or `monthly`. */
  plan: string | null;
  /** `purchase_failed`: `cancelled`, `failed`, `offline`, `store_unavailable`. */
  why: string | null;
}

export interface PaymentsInput {
  paywall: PaywallEvent[];
  store: StoreEvent[];
  /** Accounts the owner granted Pro (or that are the owner's own): left out of every count, rate and sum. */
  excludeUsers: readonly string[];
}

export interface PlanCounts {
  total: number;
  yearly: number;
  monthly: number;
}

export interface PaymentsReport {
  /** No paywall event and no store event in the period. */
  empty: boolean;
  /** Distinct devices that reached each step. */
  funnel: { shown: number; dismissed: number; planSelected: number; purchaseStarted: number; purchaseFailed: number };
  rates: { selectedOfShown: number | null; startedOfSelected: number | null };
  /** Distinct devices per reason, sorted by reason. */
  byReason: { reason: string; shown: number; dismissed: number }[];
  plansChosen: { yearly: number; monthly: number };
  failures: { why: string; count: number }[];
  storeByType: Record<StoreEventType, PlanCounts>;
  /** Trials at least `TRIAL_DAYS` old: how many, how many were paid after. */
  trialConversion: { trials: number; paid: number; rate: number | null };
  revenueUsd: { total: number; yearly: number; monthly: number };
  /** Store events from licence testers (counted above, left out of revenue). */
  sandboxEvents: number;
}

export const TRIAL_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const STORE_TYPES: StoreEventType[] = ['trial_started', 'purchase', 'renewal', 'cancellation', 'uncancellation', 'billing_issue', 'expiration', 'refund', 'refund_reversed', 'extension', 'transfer', 'other'];

const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const distinct = (events: PaywallEvent[], name: PaywallEventName): number => new Set(events.filter((e) => e.name === name).map((e) => e.deviceId)).size;

export function paymentsReport(input: PaymentsInput, period: 'all' | '7d', now: Date): PaymentsReport {
  const since = period === '7d' ? now.getTime() - 7 * DAY_MS : -Infinity;
  const excluded = new Set(input.excludeUsers);
  const inPeriod = (d: Date): boolean => d.getTime() >= since;

  const paywall = input.paywall.filter((e) => inPeriod(e.occurredAt));
  // Everything the store said about the people we count; the period applies to what is counted, not to matching a payment to its trial.
  const allStore = input.store.filter((e) => !(e.userId && excluded.has(e.userId)));
  const store = allStore.filter((e) => inPeriod(e.occurredAt));

  const reasons = new Map<string, { shown: Set<string>; dismissed: Set<string> }>();
  for (const e of paywall) {
    if (e.name !== 'paywall_shown' && e.name !== 'paywall_dismissed') continue;
    const key = e.reason || '?';
    const row = reasons.get(key) ?? { shown: new Set<string>(), dismissed: new Set<string>() };
    (e.name === 'paywall_shown' ? row.shown : row.dismissed).add(e.deviceId);
    reasons.set(key, row);
  }

  const chosen = (plan: 'yearly' | 'monthly'): number => new Set(paywall.filter((e) => e.name === 'plan_selected' && e.plan === plan).map((e) => e.deviceId)).size;
  const failed = new Map<string, number>();
  for (const e of paywall) if (e.name === 'purchase_failed') failed.set(e.why || '?', (failed.get(e.why || '?') ?? 0) + 1);

  const funnel = {
    shown: distinct(paywall, 'paywall_shown'),
    dismissed: distinct(paywall, 'paywall_dismissed'),
    planSelected: distinct(paywall, 'plan_selected'),
    purchaseStarted: distinct(paywall, 'purchase_started'),
    purchaseFailed: distinct(paywall, 'purchase_failed'),
  };

  const storeByType = Object.fromEntries(STORE_TYPES.map((t) => [t, { total: 0, yearly: 0, monthly: 0 }])) as Record<StoreEventType, PlanCounts>;
  for (const e of store) {
    const row = storeByType[e.type] ?? storeByType.other;
    row.total += 1;
    if (e.plan) row[e.plan] += 1;
  }

  // A trial converts when the same account pays (a purchase, or the renewal the store reports for the first payment) after it started.
  const matured = store.filter((e) => e.type === 'trial_started' && now.getTime() - e.occurredAt.getTime() >= TRIAL_DAYS * DAY_MS);
  const paid = matured.filter((t) => t.userId && allStore.some((p) => p.userId === t.userId && (p.type === 'purchase' || p.type === 'renewal') && p.occurredAt.getTime() > t.occurredAt.getTime())).length;

  let yearly = 0;
  let monthly = 0;
  let sandboxEvents = 0;
  for (const e of store) {
    if (e.sandbox) {
      sandboxEvents += 1;
      continue;
    }
    const micros = e.priceUsdMicros ?? 0;
    const delta = e.type === 'purchase' || e.type === 'renewal' ? micros : e.type === 'refund' ? -Math.abs(micros) : 0;
    if (e.plan === 'yearly') yearly += delta;
    else if (e.plan === 'monthly') monthly += delta;
  }

  return {
    empty: paywall.length === 0 && store.length === 0,
    funnel,
    rates: { selectedOfShown: ratio(funnel.planSelected, funnel.shown), startedOfSelected: ratio(funnel.purchaseStarted, funnel.planSelected) },
    byReason: [...reasons.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([reason, r]) => ({ reason, shown: r.shown.size, dismissed: r.dismissed.size })),
    plansChosen: { yearly: chosen('yearly'), monthly: chosen('monthly') },
    failures: [...failed.entries()].sort(([, a], [, b]) => b - a).map(([why, count]) => ({ why, count })),
    storeByType,
    trialConversion: { trials: matured.length, paid, rate: ratio(paid, matured.length) },
    revenueUsd: { total: (yearly + monthly) / 1e6, yearly: yearly / 1e6, monthly: monthly / 1e6 },
    sandboxEvents,
  };
}
