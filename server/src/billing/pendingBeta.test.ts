// Pro promised to an email before its account exists (the landing's Android beta list): applied at the first sign-in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPro } from './entitlement.js';
import { createMemoryBillingStore } from './memoryStore.js';
import { grantPendingBeta, readPending, setPending } from './pendingBeta.js';

const NOW = new Date('2026-12-04T10:00:00Z');
const U = '11111111-1111-4111-8111-111111111111';

test('nothing is pending until the owner saves a list', async () => {
  const store = createMemoryBillingStore();
  assert.deepEqual(await readPending(store), { emails: [], until: null });
  assert.equal(await grantPendingBeta(store, U, 'a@x.co', NOW), false);
});

test('a listed email gets an owner grant with the end date; the match ignores case and spaces', async () => {
  const store = createMemoryBillingStore();
  await setPending(store, { emails: ['a@x.co'], until: '2027-01-31T23:59:59.000Z' }, NOW);
  assert.equal(await grantPendingBeta(store, U, '  A@X.co ', NOW), true);
  const row = await store.entitlement(U, 'owner');
  assert.equal(row?.reason, 'beta-lead');
  assert.deepEqual(row?.expiresAt, new Date('2027-01-31T23:59:59Z'));
  assert.equal(isPro(await store.entitlementsOf(U), NOW), true);
});

test('an email that is not on the list gets nothing', async () => {
  const store = createMemoryBillingStore();
  await setPending(store, { emails: ['a@x.co'], until: null }, NOW);
  assert.equal(await grantPendingBeta(store, U, 'b@x.co', NOW), false);
  assert.equal(await store.entitlement(U, 'owner'), null);
});

test('an account that already has an owner row (given, or revoked) is left alone', async () => {
  const store = createMemoryBillingStore();
  await setPending(store, { emails: ['a@x.co'], until: null }, NOW);
  await store.putEntitlement({ userId: U, source: 'owner', plan: 'owner', status: 'expired', since: NOW, expiresAt: NOW, willRenew: false, reason: 'beta · revoked: refund', updatedAt: NOW });
  assert.equal(await grantPendingBeta(store, U, 'a@x.co', NOW), false);
  assert.equal((await store.entitlement(U, 'owner'))?.status, 'expired');
});

test('a list whose end date has passed grants nothing', async () => {
  const store = createMemoryBillingStore();
  await setPending(store, { emails: ['a@x.co'], until: '2026-12-01T00:00:00.000Z' }, NOW);
  assert.equal(await grantPendingBeta(store, U, 'a@x.co', NOW), false);
});

test('a malformed stored value reads as an empty list', async () => {
  const store = createMemoryBillingStore();
  await store.setSetting('beta_pending', { emails: 'nope' }, NOW);
  assert.deepEqual(await readPending(store), { emails: [], until: null });
});
