// GET /api/entitlement (spec 025) through Fastify's inject, with in-memory stores.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createRecordingMailer } from '../auth/mailer.js';
import { createMemoryStore } from '../auth/memoryStore.js';
import { hashToken } from '../auth/tokens.js';
import { grantByOwner, type Entitlement } from '../billing/entitlement.js';
import { createMemoryBillingStore } from '../billing/memoryStore.js';
import type { RcSubscriber, RevenueCatClient } from '../billing/revenuecat.js';
import type { BillingStore } from '../billing/store.js';

const NOW = new Date('2026-11-20T10:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
let app: FastifyInstance;
let billing: BillingStore;
let userId: string;
let headers: { authorization: string };
let rc: { subscriber: RcSubscriber | Error; calls: string[] };

beforeEach(async () => {
  billing = createMemoryBillingStore();
  rc = { subscriber: { entitlements: {}, subscriptions: {} }, calls: [] };
  const fake: RevenueCatClient = {
    async fetchSubscriber(id) {
      rc.calls.push(id);
      if (rc.subscriber instanceof Error) throw rc.subscriber;
      return rc.subscriber;
    },
  };
  const store = createMemoryStore();
  app = buildApp({
    logger: false,
    billing,
    revenuecat: fake,
    now: () => NOW,
    auth: { store, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 },
  });
  const r = await store.signIn({ email: 'a@x.co', deviceId: 'dev_00000000000000000000000000000001', tokenHash: hashToken('tok'), now: NOW });
  userId = r.userId;
  headers = { authorization: 'Bearer tok' };
});

const get = () => app.inject({ method: 'GET', url: '/api/entitlement', headers });
const storeRow = (over: Partial<Entitlement> = {}): Entitlement => ({
  userId, source: 'store', plan: 'yearly', status: 'active', since: NOW, expiresAt: day(365), willRenew: true, reason: null, updatedAt: NOW, ...over,
});

test('needs a session', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/entitlement' })).statusCode, 401);
  assert.equal((await app.inject({ method: 'GET', url: '/api/entitlement', headers: { authorization: 'Bearer nope' } })).statusCode, 401);
});

test('a new account is free, with the user id and the switches', async () => {
  const res = await get();
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), {
    ok: true, user_id: userId, pro: false, status: 'none', plan: null, expires_at: null, will_renew: false, free_max_level: 2, enforced: false,
  });
});

test('a trial is Pro with its end date', async () => {
  await billing.putEntitlement(storeRow({ status: 'trial', expiresAt: day(7) }));
  const b = (await get()).json();
  assert.equal(b.pro, true);
  assert.equal(b.status, 'trial');
  assert.equal(b.plan, 'yearly');
  assert.equal(b.expires_at, day(7).toISOString());
  assert.equal(b.will_renew, true);
});

test('an owner grant without an end is Pro for good', async () => {
  await billing.putEntitlement(grantByOwner({ userId, reason: 'beta', until: null, now: NOW }));
  const b = (await get()).json();
  assert.equal(b.pro, true);
  assert.equal(b.plan, 'owner');
  assert.equal(b.expires_at, null);
});

test('an ended subscription reads as expired, not Pro', async () => {
  await billing.putEntitlement(storeRow({ status: 'expired', expiresAt: day(-1) }));
  const b = (await get()).json();
  assert.equal(b.pro, false);
  assert.equal(b.status, 'expired');
});

test('the real state is reported even while enforcement is on, with the switches', async () => {
  await billing.setSetting('paywall_enforced', true, NOW);
  await billing.setSetting('free_max_level', 3, NOW);
  const b = (await get()).json();
  assert.equal(b.enforced, true);
  assert.equal(b.free_max_level, 3);
  assert.equal(b.pro, false);
});

test('a test user sees enforced:true while the global switch is off', async () => {
  await billing.setSetting('paywall_test_users', [userId], NOW);
  assert.equal((await get()).json().enforced, true);
});

// ---- POST /api/entitlement/refresh ----

const post = () => app.inject({ method: 'POST', url: '/api/entitlement/refresh', headers });
const paid = (over: Record<string, unknown> = {}): RcSubscriber => ({
  entitlements: { pro: { expires_date: day(365).toISOString(), grace_period_expires_date: null, product_identifier: 'ear_warrior_pro:yearly', purchase_date: NOW.toISOString() } },
  subscriptions: { 'ear_warrior_pro:yearly': { period_type: 'trial', expires_date: day(7).toISOString(), purchase_date: NOW.toISOString(), ...over } },
});

test('refresh needs a session', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/entitlement/refresh' })).statusCode, 401);
  assert.equal(rc.calls.length, 0);
});

test('refresh asks RevenueCat about this account and stores what it says', async () => {
  rc.subscriber = paid();
  const res = await post();
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(rc.calls, [userId]);
  const b = res.json();
  assert.equal(b.pro, true);
  assert.equal(b.status, 'trial');
  assert.equal(b.plan, 'yearly');
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'trial');
  assert.equal((await get()).json().pro, true);
});

test('refresh with no Pro entitlement at RevenueCat leaves a free account free', async () => {
  const res = await post();
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().pro, false);
  assert.equal(res.json().status, 'none');
});

test('refresh ends a store row that RevenueCat no longer knows, and keeps an owner grant', async () => {
  await billing.putEntitlement(storeRow());
  await billing.putEntitlement(grantByOwner({ userId, reason: 'beta', until: null, now: NOW }));
  const res = await post();
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'expired');
  assert.equal(res.json().pro, true, 'the owner grant still counts');
  assert.equal(res.json().plan, 'owner');
});

test('refresh when RevenueCat fails: 502, the old state stays', async () => {
  await billing.putEntitlement(storeRow());
  rc.subscriber = new Error('timeout');
  const res = await post();
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error, 'store_failed');
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'active');
});

test('refresh is limited to 10 a minute per account', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await post()).statusCode, 200);
  const res = await post();
  assert.equal(res.statusCode, 429);
  assert.equal(res.json().error, 'rate_limited');
});

test('refresh without a configured RevenueCat key answers 503', async () => {
  delete process.env.REVENUECAT_SECRET_KEY;
  const store = createMemoryStore();
  const bare = buildApp({ logger: false, billing, now: () => NOW, auth: { store, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 } });
  await store.signIn({ email: 'b@x.co', deviceId: 'dev_00000000000000000000000000000009', tokenHash: hashToken('tokb'), now: NOW });
  const res = await bare.inject({ method: 'POST', url: '/api/entitlement/refresh', headers: { authorization: 'Bearer tokb' } });
  assert.equal(res.statusCode, 503);
});
