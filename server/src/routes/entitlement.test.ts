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
import type { BillingStore } from '../billing/store.js';

const NOW = new Date('2026-11-20T10:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
let app: FastifyInstance;
let billing: BillingStore;
let userId: string;
let headers: { authorization: string };

beforeEach(async () => {
  billing = createMemoryBillingStore();
  const store = createMemoryStore();
  app = buildApp({
    logger: false,
    billing,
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
