// POST /api/billing/revenuecat (spec 025) through Fastify's inject, with in-memory stores.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createRecordingMailer } from '../auth/mailer.js';
import { createMemoryStore } from '../auth/memoryStore.js';
import { hashToken } from '../auth/tokens.js';
import { isPro } from '../billing/entitlement.js';
import { createMemoryBillingStore } from '../billing/memoryStore.js';
import type { BillingStore } from '../billing/store.js';

const NOW = new Date('2026-11-20T10:00:00Z');
const SECRET = 'whsec_test';
const ms = (iso: string) => Date.parse(iso);

let app: FastifyInstance;
let billing: BillingStore;
let userId: string;
let seq = 0;

beforeEach(async () => {
  billing = createMemoryBillingStore();
  const store = createMemoryStore();
  app = buildApp({
    logger: false,
    billing,
    webhookSecret: SECRET,
    now: () => NOW,
    auth: { store, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 },
  });
  userId = (await store.signIn({ email: 'w@x.co', deviceId: 'dev_00000000000000000000000000000001', tokenHash: hashToken('t'), now: NOW })).userId;
});

const body = (over: Record<string, unknown> = {}) => ({
  api_version: '1.0',
  event: {
    id: `evt-${++seq}`,
    type: 'INITIAL_PURCHASE',
    app_user_id: userId,
    product_id: 'ear_warrior_pro:yearly',
    period_type: 'TRIAL',
    event_timestamp_ms: ms('2026-11-20T10:00:05Z'),
    expiration_at_ms: ms('2026-11-27T10:00:00Z'),
    price: 0,
    price_in_purchased_currency: 0,
    currency: 'EUR',
    environment: 'PRODUCTION',
    ...over,
  },
});
const send = (payload: unknown, headers: Record<string, string> = { authorization: SECRET }) =>
  app.inject({ method: 'POST', url: '/api/billing/revenuecat', headers, payload: payload as object });
const events = () => billing.storeEventsBetween(new Date(0), new Date('2100-01-01'));

test('a wrong or missing Authorization is refused and nothing is stored', async () => {
  assert.equal((await send(body(), {})).statusCode, 401);
  assert.equal((await send(body(), { authorization: 'nope' })).statusCode, 401);
  assert.equal((await events()).length, 0);
  assert.deepEqual(await billing.entitlementsOf(userId), []);
});

test('without a configured secret the route does not exist', async () => {
  delete process.env.REVENUECAT_WEBHOOK_AUTH;
  const bare = buildApp({ logger: false, billing, now: () => NOW });
  const res = await bare.inject({ method: 'POST', url: '/api/billing/revenuecat', payload: body() as object });
  assert.equal(res.statusCode, 404);
});

test('a malformed body is a 400', async () => {
  assert.equal((await send({ hello: 1 })).statusCode, 400);
});

test('a trial start stores one event and makes the account Pro', async () => {
  const res = await send(body());
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), { ok: true });
  const [e] = await events();
  assert.equal(e.type, 'trial_started');
  assert.equal(e.userId, userId);
  const row = await billing.entitlement(userId, 'store');
  assert.equal(row?.status, 'trial');
  assert.equal(row?.plan, 'yearly');
  assert.equal(isPro(await billing.entitlementsOf(userId), NOW), true);
});

test('the same event id again is acknowledged as a duplicate and changes nothing', async () => {
  const b = body();
  await send(b);
  const before = await billing.entitlement(userId, 'store');
  const again = await send(b);
  assert.equal(again.statusCode, 200);
  assert.deepEqual(again.json(), { ok: true, duplicate: true });
  assert.equal((await events()).length, 1);
  assert.deepEqual(await billing.entitlement(userId, 'store'), before);
});

test('trial, first payment, cancellation and refund move the entitlement the way the rules say', async () => {
  await send(body());
  await send(body({ type: 'RENEWAL', period_type: 'NORMAL', event_timestamp_ms: ms('2026-11-27T10:00:00Z'), expiration_at_ms: ms('2027-11-27T10:00:00Z'), price: 43.1, price_in_purchased_currency: 39.99 }));
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'active');
  await send(body({ type: 'CANCELLATION', cancel_reason: 'UNSUBSCRIBE', event_timestamp_ms: ms('2026-12-01T10:00:00Z'), expiration_at_ms: ms('2027-11-27T10:00:00Z') }));
  const cancelled = await billing.entitlement(userId, 'store');
  assert.equal(cancelled?.willRenew, false);
  assert.equal(isPro([cancelled!], new Date('2027-01-01')), true);
  await send(body({ type: 'CANCELLATION', cancel_reason: 'CUSTOMER_SUPPORT', price: -43.1, price_in_purchased_currency: -39.99, event_timestamp_ms: ms('2026-12-05T10:00:00Z') }));
  const refunded = await billing.entitlement(userId, 'store');
  assert.equal(refunded?.status, 'expired');
  assert.equal(isPro([refunded!], new Date('2026-12-06')), false);
  assert.deepEqual((await events()).map((e) => e.type), ['trial_started', 'renewal', 'cancellation', 'refund']);
});

test('an event delivered late does not undo a newer state', async () => {
  await send(body({ type: 'RENEWAL', period_type: 'NORMAL', event_timestamp_ms: ms('2026-12-20T10:00:00Z'), expiration_at_ms: ms('2027-12-20T10:00:00Z') }));
  await send(body({ type: 'EXPIRATION', event_timestamp_ms: ms('2026-12-01T10:00:00Z') }));
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'active');
  assert.equal((await events()).length, 2, 'the late event is still recorded');
});

test('an unknown account is recorded and grants nothing', async () => {
  const res = await send(body({ app_user_id: '$RCAnonymousID:abc123' }));
  assert.equal(res.statusCode, 200);
  assert.equal((await events())[0].userId, null);
  const stranger = await send(body({ app_user_id: '00000000-0000-0000-0000-00000000dead' }));
  assert.equal(stranger.statusCode, 200);
  assert.deepEqual(await billing.entitlementsOf('00000000-0000-0000-0000-00000000dead'), []);
});

test('a sandbox purchase unlocks Pro and is flagged', async () => {
  await send(body({ environment: 'SANDBOX' }));
  assert.equal((await events())[0].sandbox, true);
  assert.equal((await billing.entitlement(userId, 'store'))?.status, 'trial');
});

test('a store failure answers 502 so RevenueCat retries', async () => {
  const broken: BillingStore = { ...billing, insertStoreEvent: async () => { throw new Error('db down'); } };
  const store = createMemoryStore();
  const a = buildApp({ logger: false, billing: broken, webhookSecret: SECRET, now: () => NOW, auth: { store, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 } });
  const uid = (await store.signIn({ email: 'f@x.co', deviceId: 'dev_00000000000000000000000000000002', tokenHash: hashToken('t2'), now: NOW })).userId;
  const res = await a.inject({ method: 'POST', url: '/api/billing/revenuecat', headers: { authorization: SECRET }, payload: body({ app_user_id: uid }) as object });
  assert.equal(res.statusCode, 502);
});
