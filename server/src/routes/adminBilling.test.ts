// The owner's Pro tools (spec 025 FR-013, plan D2): grant and revoke Pro, grant the beta testers, change the switches.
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
import type { LedgerStore } from '../progress/ledger.js';

const NOW = new Date('2026-11-20T10:00:00Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const AUTH = { authorization: `Basic ${Buffer.from('admin:pw').toString('base64')}` };
let saved: string | undefined;
let app: FastifyInstance;
let auth: AuthStore;
let billing: BillingStore;
let ledger: LedgerStore;
let seq = 0;

beforeEach(() => {
  saved = process.env.ADMIN_PASSWORD;
  process.env.ADMIN_PASSWORD = 'pw';
  auth = createMemoryStore();
  billing = createMemoryBillingStore();
  ledger = createMemoryLedgerStore();
  app = buildApp({
    logger: false,
    billing,
    ledger,
    now: () => NOW,
    auth: { store: auth, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 },
  });
});
afterEach(() => {
  if (saved === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = saved;
});

const account = async (email: string, at = day(-30)) => (await auth.signIn({ email, deviceId: `dev_${String(++seq).padStart(32, '0')}`, tokenHash: hashToken(`t${seq}`), now: at })).userId;
const guest = async (at = day(-30)) => (await auth.anonymousSession({ deviceId: `dev_${String(++seq).padStart(32, '0')}`, tokenHash: hashToken(`g${seq}`), now: at })).userId;
const post = (url: string, payload: object = {}, headers: Record<string, string> = AUTH) => app.inject({ method: 'POST', url, headers, payload });
const pro = async (userId: string) => isPro(await billing.entitlementsOf(userId), NOW);

test('every route needs the admin login, and refuses a cross-site post', async () => {
  for (const [method, url] of [['POST', '/admin/billing/grant'], ['POST', '/admin/billing/revoke'], ['POST', '/admin/billing/grant-beta'], ['POST', '/admin/billing/settings'], ['GET', '/admin/billing/settings'], ['GET', '/admin/billing']] as const) {
    assert.equal((await app.inject({ method, url, payload: method === 'POST' ? {} : undefined })).statusCode, 401, url);
  }
  const cross = await post('/admin/billing/grant', { email: 'a@x.co', reason: 'x' }, { ...AUTH, origin: 'https://evil.example' });
  assert.equal(cross.statusCode, 403);
});

test('grant by email makes the account Pro, with the reason and an optional end', async () => {
  const id = await account('a@x.co');
  const res = await post('/admin/billing/grant', { email: 'A@x.co', reason: 'beta tester', until: day(90).toISOString() });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().user_id, id);
  const row = await billing.entitlement(id, 'owner');
  assert.equal(row?.reason, 'beta tester');
  assert.deepEqual(row?.expiresAt, day(90));
  assert.equal(await pro(id), true);
});

test('grant by user id, with no end', async () => {
  const id = await guest();
  const res = await post('/admin/billing/grant', { user_id: id, reason: 'gift' });
  assert.equal(res.statusCode, 200);
  assert.equal((await billing.entitlement(id, 'owner'))?.expiresAt, null);
});

test('grant needs a known account and a reason', async () => {
  assert.equal((await post('/admin/billing/grant', { email: 'nobody@x.co', reason: 'x' })).statusCode, 404);
  assert.equal((await post('/admin/billing/grant', { user_id: '00000000-0000-0000-0000-00000000dead', reason: 'x' })).statusCode, 404);
  await account('a@x.co');
  assert.equal((await post('/admin/billing/grant', { email: 'a@x.co' })).statusCode, 400);
  assert.equal((await post('/admin/billing/grant', { reason: 'x' })).statusCode, 400);
});

test('revoke ends an owner grant and keeps both reasons; a store purchase is not touched', async () => {
  const id = await account('a@x.co');
  await post('/admin/billing/grant', { email: 'a@x.co', reason: 'beta' });
  await billing.putEntitlement({ userId: id, source: 'store', plan: 'yearly', status: 'active', since: NOW, expiresAt: day(300), willRenew: true, reason: null, updatedAt: NOW });
  const res = await post('/admin/billing/revoke', { email: 'a@x.co', reason: 'thanks' });
  assert.equal(res.statusCode, 200, res.body);
  const owner = await billing.entitlement(id, 'owner');
  assert.equal(owner?.status, 'expired');
  assert.match(owner?.reason ?? '', /beta.*thanks/);
  assert.equal((await billing.entitlement(id, 'store'))?.status, 'active');
});

test('revoke of an account with no grant is a 404', async () => {
  await account('a@x.co');
  assert.equal((await post('/admin/billing/revoke', { email: 'a@x.co', reason: 'x' })).statusCode, 404);
});

test('grant-beta is a dry run by default: it counts, writes nothing', async () => {
  const withMail = await account('a@x.co');
  const res = await post('/admin/billing/grant-beta', { before: NOW.toISOString() });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), { ok: true, dry_run: true, granted: 1, already: 0, skipped: 0 });
  assert.equal(await pro(withMail), false);
});

test('grant-beta with dry_run=0 grants accounts with an email, or with any phrase played, created before the date', async () => {
  const withMail = await account('a@x.co');
  const playing = await guest();
  await ledger.recordCheck(
    { userId: playing, checkId: 'c1', tuneId: 'mary', phrase: 0, played: [64], noteResults: [], accuracy: 100, passed: true, localDay: '2026-11-10', checkedAt: day(-10), now: day(-10) },
    () => ({ xp: 10, base: 10, level_mult: 1, attempt_no: 1, attempt_factor: 1, hint_factor: 1, cap_factor: 1, reason: null }),
  );
  const idle = await guest(); // a robot: no email, never played
  const late = await account('late@x.co', day(5)); // created after the date
  const res = await post('/admin/billing/grant-beta?dry_run=0', { before: NOW.toISOString(), until: day(60).toISOString() });
  assert.deepEqual(res.json(), { ok: true, dry_run: false, granted: 2, already: 0, skipped: 1 });
  assert.equal(await pro(withMail), true);
  assert.equal(await pro(playing), true);
  assert.equal(await pro(idle), false);
  assert.equal(await pro(late), false);
  assert.equal((await billing.entitlement(withMail, 'owner'))?.reason, 'beta');
  assert.deepEqual((await billing.entitlement(withMail, 'owner'))?.expiresAt, day(60));
});

test('grant-beta run again changes nothing: the ones that have a grant are counted as already', async () => {
  await account('a@x.co');
  await post('/admin/billing/grant-beta?dry_run=0', { before: NOW.toISOString() });
  const again = await post('/admin/billing/grant-beta?dry_run=0', { before: NOW.toISOString() });
  assert.deepEqual(again.json(), { ok: true, dry_run: false, granted: 0, already: 1, skipped: 0 });
});

test('grant-beta needs a date', async () => {
  assert.equal((await post('/admin/billing/grant-beta', {})).statusCode, 400);
  assert.equal((await post('/admin/billing/grant-beta', { before: 'yesterday' })).statusCode, 400);
});

test('settings: read, change enforcement and the free level, and refuse a level below the on-device levels', async () => {
  const read = await app.inject({ method: 'GET', url: '/admin/billing/settings', headers: AUTH });
  assert.deepEqual(read.json(), { ok: true, free_max_level: 2, paywall_enforced: false, takes_effect_within_s: 60 });
  const set = await post('/admin/billing/settings', { paywall_enforced: true, free_max_level: 3 });
  assert.equal(set.statusCode, 200, set.body);
  assert.deepEqual(set.json(), { ok: true, free_max_level: 3, paywall_enforced: true, takes_effect_within_s: 60 });
  assert.equal(await billing.getSetting('paywall_enforced'), true);
  assert.equal((await post('/admin/billing/settings', { free_max_level: 1 })).statusCode, 422);
  assert.equal((await post('/admin/billing/settings', { free_max_level: 'two' })).statusCode, 400);
  assert.equal((await post('/admin/billing/settings', {})).statusCode, 400);
});

test('the page renders for the owner with the current switches and the forms', async () => {
  const res = await app.inject({ method: 'GET', url: '/admin/billing', headers: AUTH });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'] as string, /text\/html/);
  assert.match(res.body, /paywall_enforced/);
  assert.match(res.body, /grant-beta/);
});

test('test users: set by email, read back as ids, replaced as a whole, unknown email refused', async () => {
  const a = await account('a@x.co');
  const b = await account('b@x.co');
  assert.deepEqual((await app.inject({ method: 'GET', url: '/admin/billing/test-users', headers: AUTH })).json(), { ok: true, user_ids: [], takes_effect_within_s: 60 });
  const set = await post('/admin/billing/test-users', { emails: ['A@x.co', 'b@x.co'] });
  assert.equal(set.statusCode, 200);
  assert.deepEqual(set.json().user_ids, [a, b]);
  assert.deepEqual(await billing.getSetting('paywall_test_users'), [a, b]);
  assert.equal((await post('/admin/billing/test-users', { emails: ['a@x.co', 'nobody@x.co'] })).statusCode, 404);
  assert.deepEqual(await billing.getSetting('paywall_test_users'), [a, b]); // an unknown email changes nothing
  assert.deepEqual((await post('/admin/billing/test-users', { emails: [] })).json().user_ids, []);
  assert.equal((await post('/admin/billing/test-users', { emails: 'a@x.co' })).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/admin/billing/test-users', payload: { emails: [] } })).statusCode, 401);
});
