// Pure rules of the Pro entitlement (spec 025): how a store event or an owner grant changes it, who counts as Pro.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { foldStoreEvent, grantByOwner, isPro, mergeEntitlements, revokeByOwner, viewOf, type Entitlement, type StoreEvent } from './entitlement.js';

const U = '00000000-0000-0000-0000-000000000001';
const at = (s: string) => new Date(`2026-11-20T${s}:00Z`);
const day = (n: number) => new Date(Date.parse('2026-11-20T10:00:00Z') + n * 86_400_000);

const ev = (over: Partial<StoreEvent>): StoreEvent => ({
  eventId: 'e1',
  userId: U,
  type: 'purchase',
  plan: 'yearly',
  priceMicros: 39_990_000,
  currency: 'EUR',
  priceUsdMicros: 43_000_000,
  isTrial: false,
  occurredAt: at('10:00'),
  expiresAt: day(365),
  sandbox: false,
  ...over,
});
const store = (over: Partial<Entitlement> = {}): Entitlement => ({
  userId: U,
  source: 'store',
  plan: 'yearly',
  status: 'active',
  since: at('10:00'),
  expiresAt: day(365),
  willRenew: true,
  reason: null,
  updatedAt: at('10:00'),
  ...over,
});

describe('foldStoreEvent', () => {
  test('a trial start makes a trial that ends when the store says', () => {
    const e = foldStoreEvent(null, ev({ type: 'trial_started', isTrial: true, priceMicros: 0, expiresAt: day(7) }))!;
    assert.equal(e.status, 'trial');
    assert.equal(e.plan, 'yearly');
    assert.equal(e.source, 'store');
    assert.equal(e.willRenew, true);
    assert.deepEqual(e.expiresAt, day(7));
  });

  test('the first payment turns a trial into active and keeps when it began', () => {
    const trial = foldStoreEvent(null, ev({ type: 'trial_started', isTrial: true, expiresAt: day(7), occurredAt: day(0) }))!;
    const paid = foldStoreEvent(trial, ev({ eventId: 'e2', type: 'purchase', occurredAt: day(7), expiresAt: day(372) }))!;
    assert.equal(paid.status, 'active');
    assert.deepEqual(paid.since, day(0));
    assert.deepEqual(paid.expiresAt, day(372));
  });

  test('a renewal extends the end', () => {
    const e = foldStoreEvent(store({ expiresAt: day(30), plan: 'monthly' }), ev({ eventId: 'e3', type: 'renewal', plan: 'monthly', occurredAt: day(30), expiresAt: day(60) }))!;
    assert.deepEqual(e.expiresAt, day(60));
    assert.equal(e.status, 'active');
    assert.equal(e.willRenew, true);
  });

  test('a cancellation keeps Pro until the end of the paid period', () => {
    const e = foldStoreEvent(store(), ev({ eventId: 'e4', type: 'cancellation', occurredAt: day(10) }))!;
    assert.equal(e.willRenew, false);
    assert.equal(e.status, 'active');
    assert.deepEqual(e.expiresAt, day(365));
    assert.equal(isPro([e], day(100)), true);
    assert.equal(isPro([e], day(366)), false);
  });

  test('a billing issue puts the account in grace, which still counts as Pro', () => {
    const e = foldStoreEvent(store(), ev({ eventId: 'e5', type: 'billing_issue', occurredAt: day(20), expiresAt: day(25) }))!;
    assert.equal(e.status, 'grace');
    assert.equal(isPro([e], day(21)), true);
  });

  test('expiration and refund end Pro', () => {
    for (const type of ['expiration', 'refund'] as const) {
      const e = foldStoreEvent(store(), ev({ eventId: type, type, occurredAt: day(40) }))!;
      assert.equal(e.status, 'expired', type);
      assert.equal(e.willRenew, false, type);
      assert.equal(isPro([e], day(41)), false, type);
    }
  });

  test('an older event never overwrites a newer state', () => {
    const current = store({ updatedAt: day(50), expiresAt: day(80), status: 'active' });
    const late = foldStoreEvent(current, ev({ eventId: 'old', type: 'expiration', occurredAt: day(40) }));
    assert.deepEqual(late, current);
  });

  test('events that change nothing leave the entitlement as it was', () => {
    for (const type of ['transfer', 'other'] as const) {
      assert.equal(foldStoreEvent(null, ev({ type })), null, type);
      const cur = store();
      assert.deepEqual(foldStoreEvent(cur, ev({ type, occurredAt: day(5) })), cur, type);
    }
  });

  test('turning auto-renew back on keeps Pro and the end date, and sets willRenew', () => {
    const cancelled = store({ willRenew: false });
    const e = foldStoreEvent(cancelled, ev({ eventId: 'u1', type: 'uncancellation', occurredAt: day(3) }))!;
    assert.equal(e.willRenew, true);
    assert.deepEqual(e.expiresAt, cancelled.expiresAt);
    assert.equal(foldStoreEvent(null, ev({ type: 'uncancellation' })), null);
  });

  test('an extension moves the end and revives an ended row', () => {
    const e = foldStoreEvent(store({ expiresAt: day(10) }), ev({ eventId: 'x1', type: 'extension', occurredAt: day(5), expiresAt: day(40) }))!;
    assert.deepEqual(e.expiresAt, day(40));
    const revived = foldStoreEvent(store({ status: 'expired', expiresAt: day(10) }), ev({ eventId: 'x2', type: 'extension', occurredAt: day(11), expiresAt: day(40) }))!;
    assert.equal(revived.status, 'active');
  });

  test('a reversed refund makes the row active again', () => {
    const e = foldStoreEvent(store({ status: 'expired', willRenew: false }), ev({ eventId: 'r1', type: 'refund_reversed', occurredAt: day(2), expiresAt: day(360) }))!;
    assert.equal(e.status, 'active');
    assert.equal(e.willRenew, true);
  });

  test('an event with no known account stores nothing', () => {
    assert.equal(foldStoreEvent(null, ev({ userId: null })), null);
  });
});

describe('isPro', () => {
  test('trial, active and grace count until they end; expired never', () => {
    for (const status of ['trial', 'active', 'grace'] as const) {
      assert.equal(isPro([store({ status, expiresAt: day(5) })], day(1)), true, status);
      assert.equal(isPro([store({ status, expiresAt: day(5) })], day(6)), false, `${status} past its end`);
    }
    assert.equal(isPro([store({ status: 'expired', expiresAt: day(5) })], day(1)), false);
  });
  test('no rows is free', () => assert.equal(isPro([], day(1)), false));
  test('an owner grant with no end counts for good', () => {
    const g = grantByOwner({ userId: U, reason: 'beta', until: null, now: at('10:00') });
    assert.equal(isPro([g], day(900)), true);
  });
  test('either source is enough', () => {
    const owner = grantByOwner({ userId: U, reason: 'tester', until: null, now: at('10:00') });
    assert.equal(isPro([store({ status: 'expired' }), owner], day(1)), true);
  });
});

describe('owner grant and revoke', () => {
  test('a grant has the owner source, the plan owner and a reason', () => {
    const g = grantByOwner({ userId: U, reason: 'beta', until: day(60), now: at('10:00') });
    assert.equal(g.source, 'owner');
    assert.equal(g.plan, 'owner');
    assert.equal(g.reason, 'beta');
    assert.deepEqual(g.expiresAt, day(60));
  });
  test('a revoke ends it and keeps the reason', () => {
    const g = grantByOwner({ userId: U, reason: 'beta', until: null, now: at('10:00') });
    const r = revokeByOwner(g, 'thanks', day(3));
    assert.equal(r.status, 'expired');
    assert.match(r.reason ?? '', /beta/);
    assert.match(r.reason ?? '', /thanks/);
    assert.equal(isPro([r], day(4)), false);
  });
});

describe('viewOf', () => {
  test('no rows: none', () => {
    assert.deepEqual(viewOf([], day(1)), { pro: false, status: 'none', plan: null, expiresAt: null, willRenew: false });
  });
  test('an active store row is reported with its plan and end', () => {
    const v = viewOf([store({ plan: 'monthly', expiresAt: day(30) })], day(1));
    assert.equal(v.pro, true);
    assert.equal(v.status, 'active');
    assert.equal(v.plan, 'monthly');
    assert.deepEqual(v.expiresAt, day(30));
  });
  test('only ended rows: expired', () => {
    assert.equal(viewOf([store({ status: 'expired' })], day(1)).status, 'expired');
    assert.equal(viewOf([store({ expiresAt: day(2) })], day(5)).status, 'expired');
  });
  test('a store row wins over an owner grant while it is Pro', () => {
    const owner = grantByOwner({ userId: U, reason: 'beta', until: null, now: at('10:00') });
    assert.equal(viewOf([owner, store()], day(1)).plan, 'yearly');
  });
});

describe('mergeEntitlements', () => {
  test('the later end wins; no end beats any end', () => {
    const a = store({ expiresAt: day(10) });
    const b = store({ expiresAt: day(30), plan: 'monthly' });
    assert.deepEqual(mergeEntitlements(a, b).expiresAt, day(30));
    assert.equal(mergeEntitlements(a, store({ expiresAt: null })).expiresAt, null);
  });
});
