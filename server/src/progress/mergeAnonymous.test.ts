// Spec 025 FR-012: signing in folds the guest's Pro into the account (the XP half is covered by the route tests).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createMemoryStore } from '../auth/memoryStore.js';
import type { AuthStore } from '../auth/store.js';
import { grantByOwner, type Entitlement, type StoreEvent } from '../billing/entitlement.js';
import { createMemoryBillingStore } from '../billing/memoryStore.js';
import type { BillingStore } from '../billing/store.js';
import { createMemoryLedgerStore } from './ledgerMemoryStore.js';
import type { LedgerStore } from './ledger.js';
import { mergeAnonymous } from './mergeAnonymous.js';

const T0 = new Date('2026-11-20T10:00:00Z');
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);
const DEV = 'dev_00000000000000000000000000000001';

let auth: AuthStore;
let ledger: LedgerStore;
let billing: BillingStore;
let guest: string;
let account: string;

const store = (userId: string, over: Partial<Entitlement> = {}): Entitlement => ({
  userId, source: 'store', plan: 'yearly', status: 'active', since: T0, expiresAt: day(365), willRenew: true, reason: null, updatedAt: T0, ...over,
});
const evt = (userId: string, eventId = 'e1'): StoreEvent => ({
  eventId, userId, type: 'purchase', plan: 'yearly', priceMicros: 39_990_000, currency: 'EUR', priceUsdMicros: 43_000_000,
  isTrial: false, occurredAt: T0, expiresAt: day(365), sandbox: false,
});

beforeEach(async () => {
  auth = createMemoryStore();
  ledger = createMemoryLedgerStore();
  billing = createMemoryBillingStore();
  guest = (await auth.anonymousSession({ deviceId: DEV, tokenHash: 'tokguest', now: T0 })).userId;
  account = (await auth.signIn({ email: 'a@x.co', deviceId: DEV, tokenHash: 'tokacct', now: T0 })).userId;
});

test('the guest\'s purchase becomes the account\'s, and the guest is gone', async () => {
  await billing.putEntitlement(store(guest));
  await billing.insertStoreEvent(evt(guest), T0);
  assert.equal(await mergeAnonymous(auth, ledger, billing, DEV, account), true);
  assert.equal((await billing.entitlement(account, 'store'))?.plan, 'yearly');
  assert.deepEqual(await billing.entitlementsOf(guest), []);
  assert.equal((await billing.storeEventsBetween(day(-1), day(1)))[0].userId, account);
  assert.equal(await auth.userExists(guest), false);
});

test('when both have a store row the one that lasts longer wins', async () => {
  await billing.putEntitlement(store(guest, { plan: 'monthly', expiresAt: day(20) }));
  await billing.putEntitlement(store(account, { plan: 'yearly', expiresAt: day(300) }));
  await mergeAnonymous(auth, ledger, billing, DEV, account);
  const rows = await billing.entitlementsOf(account);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].expiresAt, day(300));
});

test('an owner grant of the guest moves too, beside the account\'s store row', async () => {
  await billing.putEntitlement(grantByOwner({ userId: guest, reason: 'beta', until: null, now: T0 }));
  await billing.putEntitlement(store(account));
  await mergeAnonymous(auth, ledger, billing, DEV, account);
  const rows = await billing.entitlementsOf(account);
  assert.deepEqual(rows.map((r) => r.source).sort(), ['owner', 'store']);
});

test('a guest with nothing to move leaves the account as it was', async () => {
  await billing.putEntitlement(store(account));
  await mergeAnonymous(auth, ledger, billing, DEV, account);
  assert.equal((await billing.entitlementsOf(account)).length, 1);
});

test('no guest on the device: nothing happens and false is returned', async () => {
  assert.equal(await mergeAnonymous(auth, ledger, billing, 'dev_00000000000000000000000000000009', account), false);
});
