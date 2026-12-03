// RevenueCat, the subscription service behind Google Play (spec 025). Two things come from it:
//   - webhook events (renewals, cancellations, refunds ...), parsed here into our own StoreEvent;
//   - the subscriber state, asked for right after a purchase so Pro unlocks in seconds (GET /v1/subscribers/{id}).
// Field names were checked against RevenueCat's documentation on 2026-11-19 (see revenuecat.test.ts for the links).
import { z } from 'zod';
import type { Entitlement, Plan, Status, StoreEvent, StoreEventType } from './entitlement.js';

/** The entitlement id configured in RevenueCat (plan T005). */
export const ENTITLEMENT_ID = 'pro';

/** Our two paid plans from a Play product id (`<subscription>:<base plan>`); null when it says neither. */
export function planOf(productId: string | undefined | null): 'yearly' | 'monthly' | null {
  const id = (productId ?? '').toLowerCase();
  if (/year|annual/.test(id)) return 'yearly';
  if (/month/.test(id)) return 'monthly';
  return null;
}

const micros = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1_000_000) : null);
const dateOf = (ms: unknown): Date | null => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms) : null);

const WebhookBody = z.object({
  event: z
    .object({
      id: z.string().min(1).max(200),
      type: z.string().min(1).max(60),
      app_user_id: z.string().min(1).max(200),
      product_id: z.string().max(200).nullish(),
      period_type: z.string().max(20).nullish(),
      event_timestamp_ms: z.number().finite(),
      expiration_at_ms: z.number().finite().nullish(),
      price: z.number().finite().nullish(),
      price_in_purchased_currency: z.number().finite().nullish(),
      currency: z.string().max(8).nullish(),
      cancel_reason: z.string().max(40).nullish(),
      environment: z.string().max(20).nullish(),
    })
    .passthrough(),
});

function typeOf(e: z.infer<typeof WebhookBody>['event']): StoreEventType {
  switch (e.type) {
    case 'INITIAL_PURCHASE':
      return e.period_type === 'TRIAL' ? 'trial_started' : 'purchase';
    case 'RENEWAL':
      return 'renewal';
    case 'CANCELLATION':
      // A refund also arrives as a cancellation: a negative price, or a cancellation by customer support.
      return (e.price ?? 0) < 0 || e.cancel_reason === 'CUSTOMER_SUPPORT' ? 'refund' : 'cancellation';
    case 'UNCANCELLATION':
      return 'uncancellation';
    case 'BILLING_ISSUE':
      return 'billing_issue';
    case 'EXPIRATION':
      return 'expiration';
    case 'REFUND_REVERSED':
      return 'refund_reversed';
    case 'SUBSCRIPTION_EXTENDED':
      return 'extension';
    case 'TRANSFER':
      return 'transfer';
    default:
      // TEST, SUBSCRIPTION_PAUSED (the pause ends in an EXPIRATION), PRODUCT_CHANGE (the next renewal names the new plan), ...
      return 'other';
  }
}

export type ParsedWebhook = { ok: true; event: StoreEvent } | { ok: false };

/** A RevenueCat webhook body as a StoreEvent. `userId` is the raw `app_user_id`; the caller checks it is one of ours. */
export function parseWebhook(body: unknown): ParsedWebhook {
  const parsed = WebhookBody.safeParse(body);
  if (!parsed.success) return { ok: false };
  const e = parsed.data.event;
  const type = typeOf(e);
  return {
    ok: true,
    event: {
      eventId: e.id,
      userId: e.app_user_id,
      type,
      plan: planOf(e.product_id),
      priceMicros: micros(e.price_in_purchased_currency),
      currency: e.currency ?? null,
      priceUsdMicros: micros(e.price),
      isTrial: type === 'trial_started',
      occurredAt: new Date(e.event_timestamp_ms),
      expiresAt: dateOf(e.expiration_at_ms ?? null),
      sandbox: e.environment === 'SANDBOX',
    },
  };
}

// ---- GET /v1/subscribers/{app_user_id} ----

const Sub = z.object({
  period_type: z.string(),
  expires_date: z.string().nullable(),
  purchase_date: z.string(),
  unsubscribe_detected_at: z.string().nullish(),
  billing_issues_detected_at: z.string().nullish(),
  refunded_at: z.string().nullish(),
  grace_period_expires_date: z.string().nullish(),
});
const Ent = z.object({
  expires_date: z.string().nullable(),
  grace_period_expires_date: z.string().nullish(),
  product_identifier: z.string(),
  /** Google Play: the base plan (`yearly`); `product_identifier` may then be the subscription id alone. */
  product_plan_identifier: z.string().nullish(),
  purchase_date: z.string(),
});
const SubscriberBody = z.object({
  subscriber: z.object({ entitlements: z.record(z.string(), Ent), subscriptions: z.record(z.string(), Sub) }),
});

export type RcSubscriber = z.infer<typeof SubscriberBody>['subscriber'];

export interface RevenueCatClient {
  fetchSubscriber(userId: string): Promise<RcSubscriber>;
}

export function createRevenueCatClient(opts: { secretKey: string; fetch?: typeof fetch; timeoutMs?: number }): RevenueCatClient {
  const { secretKey, fetch: fetchFn = fetch, timeoutMs = 4000 } = opts;
  return {
    async fetchSubscriber(userId) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await fetchFn(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
          headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' },
          signal: ctl.signal,
        });
        if (res.status !== 200 && res.status !== 201) throw new Error(`revenuecat answered ${res.status}`);
        const body = SubscriberBody.safeParse(await res.json());
        if (!body.success) throw new Error('revenuecat answered something unexpected');
        return body.data.subscriber;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * The subscription record behind an entitlement. Keyed by the entitlement's `product_identifier` when that is the full
 * `<subscription>:<base plan>` id; when it is the subscription id alone, the record whose key starts with it (the one bought
 * at the entitlement's purchase date, else the latest).
 */
function subscriptionOf(sub: RcSubscriber, ent: z.infer<typeof Ent>): z.infer<typeof Sub> | undefined {
  const exact = sub.subscriptions[ent.product_identifier];
  if (exact) return exact;
  const base = ent.product_identifier.split(':')[0];
  const near = Object.entries(sub.subscriptions).filter(([key]) => key.split(':')[0] === base).map(([, v]) => v);
  return near.find((v) => v.purchase_date === ent.purchase_date) ?? near.sort((a, b) => b.purchase_date.localeCompare(a.purchase_date))[0];
}

/**
 * Our store row for the account as RevenueCat sees it now, or null when it has never had the Pro entitlement.
 * `updatedAt` is `now`: the snapshot already contains every event delivered before it.
 */
export function entitlementFromSubscriber(userId: string, sub: RcSubscriber, now: Date, entitlementId = ENTITLEMENT_ID): Entitlement | null {
  const ent = sub.entitlements[entitlementId];
  if (!ent) return null;
  const s = subscriptionOf(sub, ent);
  const end = (iso: string | null | undefined) => (iso ? new Date(iso) : null);
  const expires = end(ent.expires_date);
  const grace = end(ent.grace_period_expires_date) ?? end(s?.grace_period_expires_date);
  const t = now.getTime();

  let status: Status;
  let expiresAt: Date | null;
  if (s?.refunded_at) {
    status = 'expired';
    expiresAt = end(s.refunded_at);
  } else if (expires === null || expires.getTime() > t) {
    status = s?.period_type?.toLowerCase() === 'trial' ? 'trial' : 'active';
    expiresAt = expires;
  } else if (grace && grace.getTime() > t) {
    status = 'grace';
    expiresAt = grace;
  } else {
    status = 'expired';
    expiresAt = expires;
  }

  return {
    userId,
    source: 'store',
    plan: (planOf(ent.product_plan_identifier) ?? planOf(ent.product_identifier) ?? 'monthly') as Plan,
    status,
    since: new Date(ent.purchase_date),
    expiresAt,
    willRenew: status !== 'expired' && !s?.unsubscribe_detected_at && !s?.billing_issues_detected_at,
    reason: null,
    updatedAt: now,
  };
}
