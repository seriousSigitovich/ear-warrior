// RevenueCat webhook and REST shapes (spec 025). Fields checked against RevenueCat's docs on 2026-11-19:
//   https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields  (event object, event types)
//   https://www.revenuecat.com/docs/integrations/webhooks                          (auth header, retries, sandbox)
//   https://www.revenuecat.com/docs/api-v1/customer-info-model                     (subscriber object)
//   https://www.revenuecat.com/docs/api-v1/customers                               (GET /v1/subscribers/{id}: 200/201, 401)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createRevenueCatClient, entitlementFromSubscriber, parseWebhook, planOf, type RcSubscriber } from './revenuecat.js';

const U = '00000000-0000-0000-0000-000000000001';
const NOW = new Date('2026-11-20T10:00:00Z');
const ms = (iso: string) => Date.parse(iso);

const raw = (over: Record<string, unknown> = {}) => ({
  api_version: '1.0',
  event: {
    id: 'evt-1',
    type: 'INITIAL_PURCHASE',
    app_user_id: U,
    original_app_user_id: U,
    aliases: [U],
    product_id: 'ear_warrior_pro:yearly',
    period_type: 'NORMAL',
    purchased_at_ms: ms('2026-11-20T10:00:00Z'),
    expiration_at_ms: ms('2027-11-20T10:00:00Z'),
    event_timestamp_ms: ms('2026-11-20T10:00:05Z'),
    price: 43.1,
    price_in_purchased_currency: 39.99,
    currency: 'EUR',
    store: 'PLAY_STORE',
    environment: 'PRODUCTION',
    ...over,
  },
});

describe('planOf', () => {
  test('reads the plan from the Play product id (subscription:base plan)', () => {
    assert.equal(planOf('ear_warrior_pro:yearly'), 'yearly');
    assert.equal(planOf('pro:annual'), 'yearly');
    assert.equal(planOf('ear_warrior_pro:monthly'), 'monthly');
    assert.equal(planOf('mystery'), null);
    assert.equal(planOf(undefined), null);
  });
});

describe('parseWebhook', () => {
  const parse = (over: Record<string, unknown> = {}) => {
    const r = parseWebhook(raw(over));
    assert.ok(r.ok, 'parsed');
    return r.ok ? r.event : (null as never);
  };

  test('a first payment is a purchase with the price in both currencies, in micros', () => {
    const e = parse();
    assert.equal(e.type, 'purchase');
    assert.equal(e.eventId, 'evt-1');
    assert.equal(e.userId, U);
    assert.equal(e.plan, 'yearly');
    assert.equal(e.priceMicros, 39_990_000);
    assert.equal(e.priceUsdMicros, 43_100_000);
    assert.equal(e.currency, 'EUR');
    assert.equal(e.isTrial, false);
    assert.equal(e.sandbox, false);
    assert.deepEqual(e.occurredAt, new Date('2026-11-20T10:00:05Z'));
    assert.deepEqual(e.expiresAt, new Date('2027-11-20T10:00:00Z'));
  });

  test('an initial purchase with a TRIAL period is the start of a trial', () => {
    const e = parse({ period_type: 'TRIAL', price: 0, price_in_purchased_currency: 0 });
    assert.equal(e.type, 'trial_started');
    assert.equal(e.isTrial, true);
    assert.equal(e.priceMicros, 0);
  });

  test('renewal, billing issue, expiration, uncancellation, extension, refund reversed', () => {
    assert.equal(parse({ type: 'RENEWAL' }).type, 'renewal');
    assert.equal(parse({ type: 'BILLING_ISSUE' }).type, 'billing_issue');
    assert.equal(parse({ type: 'EXPIRATION', expiration_reason: 'UNSUBSCRIBE' }).type, 'expiration');
    assert.equal(parse({ type: 'UNCANCELLATION' }).type, 'uncancellation');
    assert.equal(parse({ type: 'SUBSCRIPTION_EXTENDED' }).type, 'extension');
    assert.equal(parse({ type: 'REFUND_REVERSED' }).type, 'refund_reversed');
  });

  test('a cancellation that the customer made is a cancellation; one with a negative price or by customer support is a refund', () => {
    assert.equal(parse({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', price: 43.1 }).type, 'cancellation');
    assert.equal(parse({ type: 'CANCELLATION', cancel_reason: 'BILLING_ERROR' }).type, 'cancellation');
    assert.equal(parse({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', price: -43.1, price_in_purchased_currency: -39.99 }).type, 'refund');
    assert.equal(parse({ type: 'CANCELLATION', cancel_reason: 'UNKNOWN', price: -43.1 }).type, 'refund');
    assert.equal(parse({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', price: null }).type, 'refund');
  });

  test('a transfer is kept as a transfer; test, pause, product change and unknown types change nothing', () => {
    assert.equal(parse({ type: 'TRANSFER', transferred_from: [U], transferred_to: ['x'] }).type, 'transfer');
    for (const type of ['TEST', 'SUBSCRIPTION_PAUSED', 'PRODUCT_CHANGE', 'NON_RENEWING_PURCHASE', 'SOMETHING_NEW']) {
      assert.equal(parse({ type }).type, 'other', type);
    }
  });

  test('a sandbox event is flagged', () => {
    assert.equal(parse({ environment: 'SANDBOX' }).sandbox, true);
  });

  test('missing prices stay null, a missing expiration stays null', () => {
    const e = parse({ price: null, price_in_purchased_currency: undefined, currency: null, expiration_at_ms: null });
    assert.equal(e.priceMicros, null);
    assert.equal(e.priceUsdMicros, null);
    assert.equal(e.currency, null);
    assert.equal(e.expiresAt, null);
  });

  test('rejects what is not a webhook body', () => {
    for (const bad of [null, 'x', {}, { event: null }, { event: { type: 'RENEWAL' } }, { event: { id: '', type: 'RENEWAL', app_user_id: U, event_timestamp_ms: 1 } }, { event: { id: 'a', type: 'RENEWAL', app_user_id: U, event_timestamp_ms: 'soon' } }]) {
      assert.equal(parseWebhook(bad).ok, false, JSON.stringify(bad));
    }
  });
});

describe('entitlementFromSubscriber', () => {
  const sub = (over: Partial<RcSubscriber['subscriptions'][string]> = {}, ent: Partial<RcSubscriber['entitlements'][string]> = {}): RcSubscriber => ({
    entitlements: {
      pro: { expires_date: '2027-11-20T10:00:00Z', grace_period_expires_date: null, product_identifier: 'ear_warrior_pro:yearly', purchase_date: '2026-11-20T10:00:00Z', ...ent },
    },
    subscriptions: {
      'ear_warrior_pro:yearly': {
        period_type: 'normal', expires_date: '2027-11-20T10:00:00Z', purchase_date: '2026-11-20T10:00:00Z',
        unsubscribe_detected_at: null, billing_issues_detected_at: null, refunded_at: null, grace_period_expires_date: null, ...over,
      },
    },
  });

  test('a paid subscription is active with its plan and end', () => {
    const e = entitlementFromSubscriber(U, sub(), NOW)!;
    assert.equal(e.source, 'store');
    assert.equal(e.status, 'active');
    assert.equal(e.plan, 'yearly');
    assert.equal(e.willRenew, true);
    assert.deepEqual(e.expiresAt, new Date('2027-11-20T10:00:00Z'));
    assert.deepEqual(e.since, new Date('2026-11-20T10:00:00Z'));
    assert.deepEqual(e.updatedAt, NOW);
  });

  test('a trial period is a trial', () => {
    assert.equal(entitlementFromSubscriber(U, sub({ period_type: 'trial' }), NOW)!.status, 'trial');
  });

  test('auto-renew turned off: still Pro, will not renew', () => {
    const e = entitlementFromSubscriber(U, sub({ unsubscribe_detected_at: '2026-11-25T00:00:00Z' }), NOW)!;
    assert.equal(e.status, 'active');
    assert.equal(e.willRenew, false);
  });

  test('past its end with a grace period still running is grace, ending at the grace end', () => {
    const e = entitlementFromSubscriber(U, sub({ billing_issues_detected_at: '2026-11-20T09:00:00Z', expires_date: '2026-11-20T09:00:00Z', grace_period_expires_date: '2026-11-23T09:00:00Z' }, { expires_date: '2026-11-20T09:00:00Z', grace_period_expires_date: '2026-11-23T09:00:00Z' }), NOW)!;
    assert.equal(e.status, 'grace');
    assert.deepEqual(e.expiresAt, new Date('2026-11-23T09:00:00Z'));
  });

  test('a refunded subscription is expired', () => {
    assert.equal(entitlementFromSubscriber(U, sub({ refunded_at: '2026-11-21T00:00:00Z' }), NOW)!.status, 'expired');
  });

  test('past its end it is expired', () => {
    const e = entitlementFromSubscriber(U, sub({ expires_date: '2026-11-01T00:00:00Z' }, { expires_date: '2026-11-01T00:00:00Z' }), NOW)!;
    assert.equal(e.status, 'expired');
  });

  test('a Google entitlement that names only the subscription id takes its plan and its trial from the base plan and the subscription record', () => {
    const body: RcSubscriber = {
      entitlements: { pro: { expires_date: '2027-11-20T10:00:00Z', grace_period_expires_date: null, product_identifier: 'ear_warrior_pro', product_plan_identifier: 'yearly', purchase_date: '2026-11-20T10:00:00Z' } },
      subscriptions: {
        ear_warrior_pro: { period_type: 'trial', expires_date: '2027-11-20T10:00:00Z', purchase_date: '2026-11-20T10:00:00Z', unsubscribe_detected_at: null, billing_issues_detected_at: null, refunded_at: null, grace_period_expires_date: null },
      },
    };
    const e = entitlementFromSubscriber(U, body, NOW)!;
    assert.equal(e.plan, 'yearly');
    assert.equal(e.status, 'trial');
  });

  test('no pro entitlement means nothing to store', () => {
    assert.equal(entitlementFromSubscriber(U, { entitlements: {}, subscriptions: {} }, NOW), null);
  });
});

describe('createRevenueCatClient', () => {
  const body = { request_date_ms: 1, subscriber: { entitlements: {}, subscriptions: {} } };

  test('asks for the subscriber with the secret key, the id URL-encoded', async () => {
    let seen: { url: string; auth: string | null } | null = null;
    const fetchFn = (async (url: string, init: { headers: Record<string, string> }) => {
      seen = { url, auth: init.headers.Authorization ?? null };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const sub = await createRevenueCatClient({ secretKey: 'sk_test', fetch: fetchFn }).fetchSubscriber('a/b c');
    assert.deepEqual(sub, { entitlements: {}, subscriptions: {} });
    assert.equal(seen!.url, 'https://api.revenuecat.com/v1/subscribers/a%2Fb%20c');
    assert.equal(seen!.auth, 'Bearer sk_test');
  });

  test('201 (a customer was created) is fine too', async () => {
    const fetchFn = (async () => new Response(JSON.stringify(body), { status: 201 })) as unknown as typeof fetch;
    assert.ok(await createRevenueCatClient({ secretKey: 'k', fetch: fetchFn }).fetchSubscriber(U));
  });

  test('an error status, a bad body and a timeout all throw', async () => {
    const make = (f: unknown, timeoutMs = 4000) => createRevenueCatClient({ secretKey: 'k', fetch: f as typeof fetch, timeoutMs });
    await assert.rejects(make(async () => new Response('no', { status: 401 })).fetchSubscriber(U));
    await assert.rejects(make(async () => new Response('{"nope":1}', { status: 200 })).fetchSubscriber(U));
    await assert.rejects(make((_u: string, init: { signal: AbortSignal }) => new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), 20).fetchSubscriber(U));
  });
});
