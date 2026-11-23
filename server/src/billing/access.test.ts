// The one gate (spec 025 FR-003): who may play which level. Fails open, so an outage never locks a paying learner out.
import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { grantByOwner } from './entitlement.js';
import { createAccess, type Access } from './access.js';
import { createMemoryBillingStore } from './memoryStore.js';
import { createSettings } from './settings.js';
import type { BillingStore } from './store.js';

const T0 = new Date('2026-11-20T10:00:00Z');
const FREE = '00000000-0000-0000-0000-00000000000a';
const PRO = '00000000-0000-0000-0000-00000000000b';

let store: BillingStore;
let access: Access;
const make = (s: BillingStore = store) => createAccess({ store: s, settings: createSettings(s, () => T0), now: () => T0 });

beforeEach(async () => {
  store = createMemoryBillingStore();
  await store.putEntitlement(grantByOwner({ userId: PRO, reason: 'test', until: null, now: T0 }));
  access = make();
});

describe('gate', () => {
  test('while not enforced everything is allowed', async () => {
    assert.equal(await access.gate(FREE, 9), null);
  });

  test('enforced: a free learner gets levels up to the free level and nothing above', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    access = make();
    assert.equal(await access.gate(FREE, 1), null);
    assert.equal(await access.gate(FREE, 2), null);
    assert.deepEqual(await access.gate(FREE, 3), { level: 3, freeMaxLevel: 2 });
    assert.deepEqual(await access.gate(FREE, 9), { level: 9, freeMaxLevel: 2 });
  });

  test('enforced: a Pro learner gets every level', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    access = make();
    assert.equal(await access.gate(PRO, 9), null);
  });

  test('enforced: an expired grant is free again', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    await store.putEntitlement(grantByOwner({ userId: FREE, reason: 'gone', until: new Date(T0.getTime() - 1000), now: new Date(T0.getTime() - 86_400_000) }));
    access = make();
    assert.deepEqual(await access.gate(FREE, 4), { level: 4, freeMaxLevel: 2 });
  });

  test('a raised free level opens that level for everyone', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    await store.setSetting('free_max_level', 3, T0);
    access = make();
    assert.equal(await access.gate(FREE, 3), null);
    assert.deepEqual(await access.gate(FREE, 4), { level: 4, freeMaxLevel: 3 });
  });

  test('fails open: if the settings cannot be read, nothing is refused', async () => {
    const broken: BillingStore = { ...store, getSetting: async () => { throw new Error('db down'); } };
    assert.equal(await make(broken).gate(FREE, 9), null);
  });

  test('fails open: if the entitlement cannot be read while enforced, nothing is refused', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    const broken: BillingStore = { ...store, entitlementsOf: async () => { throw new Error('db down'); } };
    assert.equal(await make(broken).gate(PRO, 9), null);
    assert.equal(await make(broken).gate(FREE, 9), null);
  });
});

describe('catalogView', () => {
  test('without an account the view is the free one', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    access = make();
    assert.deepEqual(await access.catalogView(null), { enforced: true, freeMaxLevel: 2, pro: false });
  });
  test('a Pro account is Pro', async () => {
    await store.setSetting('paywall_enforced', true, T0);
    access = make();
    assert.equal((await access.catalogView(PRO)).pro, true);
  });
  test('not enforced: the view says so, whoever asks', async () => {
    assert.deepEqual(await access.catalogView(FREE), { enforced: false, freeMaxLevel: 2, pro: false });
  });
  test('fails open to an unenforced view', async () => {
    const broken: BillingStore = { ...store, getSetting: async () => { throw new Error('db down'); } };
    assert.equal((await make(broken).catalogView(FREE)).enforced, false);
  });
});

describe('test users (enforcement for named accounts while the switch is off)', () => {
  const TESTER = '00000000-0000-0000-0000-00000000000c';

  beforeEach(async () => {
    await store.setSetting('paywall_test_users', [TESTER], T0);
    access = make();
  });

  test('a test user is gated like an enforced free learner; others are untouched', async () => {
    assert.deepEqual(await access.gate(TESTER, 3), { level: 3, freeMaxLevel: 2 });
    assert.equal(await access.gate(TESTER, 2), null);
    assert.equal(await access.gate(FREE, 9), null);
  });

  test('a Pro test user keeps every level', async () => {
    await store.setSetting('paywall_test_users', [PRO], T0);
    access = make();
    assert.equal(await access.gate(PRO, 9), null);
  });

  test('the catalog view and the settings answer enforced only for the test user', async () => {
    assert.deepEqual(await access.catalogView(TESTER), { enforced: true, freeMaxLevel: 2, pro: false });
    assert.equal((await access.catalogView(FREE)).enforced, false);
    assert.equal((await access.catalogView(null)).enforced, false);
    assert.equal((await access.settingsFor(TESTER)).enforced, true);
    assert.equal((await access.settingsFor(FREE)).enforced, false);
  });

  test('fails open when the list cannot be read', async () => {
    const broken: BillingStore = { ...store, getSetting: async () => { throw new Error('db down'); } };
    assert.equal(await make(broken).gate(TESTER, 9), null);
  });
});
