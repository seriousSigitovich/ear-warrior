// Behaviour every BillingStore must have. Run against memory (always) and Postgres (when reachable).
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import type { Entitlement, StoreEvent } from './entitlement.js';
import type { BillingStore } from './store.js';

const T0 = new Date('2026-11-20T10:00:00Z');
const day = (n: number) => new Date(T0.getTime() + n * 86_400_000);

const ent = (userId: string, over: Partial<Entitlement> = {}): Entitlement => ({
  userId,
  source: 'store',
  plan: 'yearly',
  status: 'active',
  since: T0,
  expiresAt: day(365),
  willRenew: true,
  reason: null,
  updatedAt: T0,
  ...over,
});
const evt = (userId: string | null, over: Partial<StoreEvent> = {}): StoreEvent => ({
  eventId: 'e1',
  userId,
  type: 'purchase',
  plan: 'yearly',
  priceMicros: 39_990_000,
  currency: 'EUR',
  priceUsdMicros: 43_000_000,
  isTrial: false,
  occurredAt: T0,
  expiresAt: day(365),
  sandbox: false,
  ...over,
});

export function runBillingContract(
  name: string,
  make: () => Promise<{ store: BillingStore; newUser: () => Promise<string> }>,
  opts: { skip?: string } = {},
): void {
  describe(`BillingStore contract: ${name}`, { skip: opts.skip }, () => {
    let s: BillingStore;
    let user: () => Promise<string>;
    beforeEach(async () => {
      ({ store: s, newUser: user } = await make());
    });

    test('an account without rows has none', async () => {
      const u = await user();
      assert.deepEqual(await s.entitlementsOf(u), []);
      assert.equal(await s.entitlement(u, 'store'), null);
    });

    test('put stores a row, a second put of the same source replaces it, another source sits beside it', async () => {
      const u = await user();
      await s.putEntitlement(ent(u));
      await s.putEntitlement(ent(u, { status: 'grace', updatedAt: day(1) }));
      await s.putEntitlement(ent(u, { source: 'owner', plan: 'owner', expiresAt: null, willRenew: false, reason: 'beta' }));
      const rows = await s.entitlementsOf(u);
      assert.equal(rows.length, 2);
      const store = await s.entitlement(u, 'store');
      assert.equal(store?.status, 'grace');
      assert.deepEqual(store?.expiresAt, day(365));
      assert.deepEqual(store?.updatedAt, day(1));
      const owner = await s.entitlement(u, 'owner');
      assert.equal(owner?.expiresAt, null);
      assert.equal(owner?.reason, 'beta');
    });

    test('a store event is stored once; a repeat of its id is refused', async () => {
      const u = await user();
      assert.equal(await s.insertStoreEvent(evt(u), T0), true);
      assert.equal(await s.insertStoreEvent(evt(u, { type: 'renewal' }), T0), false);
      const all = await s.storeEventsBetween(day(-1), day(1));
      assert.equal(all.length, 1);
      assert.equal(all[0].type, 'purchase');
      assert.equal(all[0].priceMicros, 39_990_000);
      assert.equal(all[0].currency, 'EUR');
      assert.equal(all[0].sandbox, false);
    });

    test('a sandbox event keeps its flag', async () => {
      const u = await user();
      await s.insertStoreEvent(evt(u, { eventId: 'sb', sandbox: true }), T0);
      assert.equal((await s.storeEventsBetween(day(-1), day(1)))[0].sandbox, true);
    });

    test('an event of an unknown account is kept with no user', async () => {
      assert.equal(await s.insertStoreEvent(evt(null, { eventId: 'x' }), T0), true);
      assert.equal((await s.storeEventsBetween(day(-1), day(1)))[0].userId, null);
    });

    test('events come back oldest first and only inside the period', async () => {
      const u = await user();
      await s.insertStoreEvent(evt(u, { eventId: 'b', occurredAt: day(2) }), T0);
      await s.insertStoreEvent(evt(u, { eventId: 'a', occurredAt: day(1) }), T0);
      await s.insertStoreEvent(evt(u, { eventId: 'c', occurredAt: day(10) }), T0);
      assert.deepEqual((await s.storeEventsBetween(day(0), day(5))).map((e) => e.eventId), ['a', 'b']);
    });

    test('moving a guest to an account re-keys the row and re-points the events', async () => {
      const guest = await user();
      const acct = await user();
      await s.putEntitlement(ent(guest));
      await s.insertStoreEvent(evt(guest), T0);
      await s.moveUser(guest, acct);
      assert.deepEqual(await s.entitlementsOf(guest), []);
      assert.equal((await s.entitlement(acct, 'store'))?.plan, 'yearly');
      assert.equal((await s.storeEventsBetween(day(-1), day(1)))[0].userId, acct);
    });

    test('moving onto an account that has a row of the same source keeps the one that lasts longer', async () => {
      const guest = await user();
      const acct = await user();
      await s.putEntitlement(ent(guest, { plan: 'monthly', expiresAt: day(30) }));
      await s.putEntitlement(ent(acct, { plan: 'yearly', expiresAt: day(300) }));
      await s.moveUser(guest, acct);
      const rows = await s.entitlementsOf(acct);
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].expiresAt, day(300));
      assert.equal(rows[0].plan, 'yearly');
      assert.deepEqual(await s.entitlementsOf(guest), []);
    });

    test('settings: unset is undefined; a set value is read back and can be replaced', async () => {
      assert.equal(await s.getSetting('paywall_enforced'), undefined);
      await s.setSetting('paywall_enforced', true, T0);
      assert.equal(await s.getSetting('paywall_enforced'), true);
      await s.setSetting('paywall_enforced', false, day(1));
      assert.equal(await s.getSetting('paywall_enforced'), false);
      await s.setSetting('free_max_level', 2, T0);
      assert.equal(await s.getSetting('free_max_level'), 2);
    });
  });
}
