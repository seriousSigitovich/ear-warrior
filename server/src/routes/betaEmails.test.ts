// Spec 025 D2, extended: the landing's Android beta list. The owner loads the emails once; an account that already
// exists is made Pro now, any other becomes Pro at its first sign-in (email code or Google).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { createRecordingMailer } from '../auth/mailer.js';
import { createMemoryStore } from '../auth/memoryStore.js';
import type { AuthStore } from '../auth/store.js';
import { hashToken } from '../auth/tokens.js';
import { isPro } from '../billing/entitlement.js';
import { createMemoryBillingStore } from '../billing/memoryStore.js';
import type { BillingStore } from '../billing/store.js';
import { createMemoryLedgerStore } from '../progress/ledgerMemoryStore.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const AUTH = { authorization: `Basic ${Buffer.from('admin:pw').toString('base64')}` };
const DEV = 'dev_00000000000000000000000000000001';
let saved: string | undefined;
let app: FastifyInstance;
let auth: AuthStore;
let billing: BillingStore;
let mailer: ReturnType<typeof createRecordingMailer>;
let seq = 0;

beforeEach(() => {
  saved = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = 'pw';
  auth = createMemoryStore();
  billing = createMemoryBillingStore();
  mailer = createRecordingMailer();
  app = buildApp({
    logger: false,
    billing,
    ledger: createMemoryLedgerStore(),
    now: () => NOW,
    auth: { store: auth, mailer, now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 123456 },
  });
});
afterEach(() => {
  if (saved === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = saved;
});

const load = (payload: object, query = '', headers: Record<string, string> = AUTH) => app.inject({ method: 'POST', url: `/admin/billing/beta-emails${query}`, headers, payload });
const account = async (email: string) => (await auth.signIn({ email, deviceId: `dev_${String(++seq).padStart(32, '0')}`, tokenHash: hashToken(`t${seq}`), now: new Date('2026-11-01T00:00:00Z') })).userId;
const pro = async (userId: string) => isPro(await billing.entitlementsOf(userId), NOW);
async function signIn(email: string) {
  await app.inject({ method: 'POST', url: '/api/auth/request', payload: { email }, remoteAddress: `10.0.0.${++seq % 200}` });
  return app.inject({ method: 'POST', url: '/api/auth/verify', payload: { email, code: mailer.sent.at(-1)!.code, device_id: DEV } });
}

test('the load needs the admin login and refuses a cross-site post', async () => {
  assert.equal((await load({ emails: ['a@x.co'] }, '', {})).statusCode, 401);
  assert.equal((await load({ emails: ['a@x.co'] }, '', { ...AUTH, origin: 'https://evil.example' })).statusCode, 403);
});

test('a bad body is refused', async () => {
  assert.equal((await load({})).statusCode, 400);
  assert.equal((await load({ emails: ['not an email'] })).statusCode, 400);
});

test('the default only counts and writes nothing', async () => {
  const id = await account('a@x.co');
  const res = await load({ emails: ['A@x.co', 'b@x.co', 'b@x.co'], until: '2027-01-31T23:59:59.000Z' });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), { ok: true, dry_run: true, listed: 2, existing: 1, granted_now: 1, pending: 1 });
  assert.equal(await pro(id), false);
});

test('dry_run=0 makes existing accounts Pro now and keeps the rest for their first sign-in', async () => {
  const id = await account('a@x.co');
  const res = await load({ emails: ['a@x.co', 'b@x.co'], until: '2027-01-31T23:59:59.000Z' }, '?dry_run=0');
  assert.deepEqual(res.json(), { ok: true, dry_run: false, listed: 2, existing: 1, granted_now: 1, pending: 1 });
  assert.equal(await pro(id), true);
  assert.equal((await billing.entitlement(id, 'owner'))?.reason, 'beta-lead');

  const first = await signIn('B@x.co');
  assert.equal(first.statusCode, 200, first.body);
  const rows = await billing.entitlementsOf(await auth.userIdByEmail('b@x.co') as string);
  assert.equal(isPro(rows, NOW), true);
});

test('an email that is not on the list stays free after sign-in', async () => {
  await load({ emails: ['a@x.co'] }, '?dry_run=0');
  assert.equal((await signIn('c@x.co')).statusCode, 200);
  assert.equal(await pro(await auth.userIdByEmail('c@x.co') as string), false);
});

test('an account the owner already revoked is not granted again by a later load', async () => {
  const id = await account('a@x.co');
  await billing.putEntitlement({ userId: id, source: 'owner', plan: 'owner', status: 'expired', since: NOW, expiresAt: NOW, willRenew: false, reason: 'beta · revoked: refund', updatedAt: NOW });
  const res = await load({ emails: ['a@x.co'] }, '?dry_run=0');
  assert.deepEqual(res.json(), { ok: true, dry_run: false, listed: 1, existing: 1, granted_now: 0, pending: 0 });
  assert.equal(await pro(id), false);
});

test('a failure while granting never blocks the sign-in', async () => {
  const broken = { ...billing, getSetting: async () => { throw new Error('boom'); } } as BillingStore;
  const a = buildApp({ logger: false, billing: broken, ledger: createMemoryLedgerStore(), now: () => NOW, auth: { store: createMemoryStore(), mailer, now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 123456 } });
  await a.inject({ method: 'POST', url: '/api/auth/request', payload: { email: 'z@x.co' }, remoteAddress: '10.9.9.9' });
  const res = await a.inject({ method: 'POST', url: '/api/auth/verify', payload: { email: 'z@x.co', code: mailer.sent.at(-1)!.code, device_id: DEV } });
  assert.equal(res.statusCode, 200, res.body);
});
