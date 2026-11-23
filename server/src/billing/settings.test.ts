// The owner's switches (spec 025): defaults, validation, a short cache.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCAL_ANSWER_MAX_LEVEL, MAX_LEVEL } from '../game/config.js';
import { createMemoryBillingStore } from './memoryStore.js';
import { DEFAULT_SETTINGS, createSettings } from './settings.js';

const T0 = new Date('2026-11-20T10:00:00Z');

test('the defaults: free levels 1–2, enforcement off', async () => {
  const s = createSettings(createMemoryBillingStore(), () => T0);
  assert.deepEqual(await s.get(), { freeMaxLevel: 2, enforced: false });
  assert.deepEqual(DEFAULT_SETTINGS, { freeMaxLevel: 2, enforced: false });
});

test('stored values are read back', async () => {
  const store = createMemoryBillingStore();
  await store.setSetting('paywall_enforced', true, T0);
  await store.setSetting('free_max_level', 3, T0);
  assert.deepEqual(await createSettings(store, () => T0).get(), { freeMaxLevel: 3, enforced: true });
});

test('junk in the store falls back to the default for that key', async () => {
  const store = createMemoryBillingStore();
  await store.setSetting('paywall_enforced', 'yes', T0);
  await store.setSetting('free_max_level', 99, T0);
  assert.deepEqual(await createSettings(store, () => T0).get(), DEFAULT_SETTINGS);
});

test('a value is cached for 60 seconds, then read again', async () => {
  const store = createMemoryBillingStore();
  let now = T0;
  const s = createSettings(store, () => now);
  assert.equal((await s.get()).enforced, false);
  await store.setSetting('paywall_enforced', true, now); // behind the cache's back
  now = new Date(T0.getTime() + 30_000);
  assert.equal((await s.get()).enforced, false);
  now = new Date(T0.getTime() + 61_000);
  assert.equal((await s.get()).enforced, true);
});

test('set validates, stores and drops the cache at once', async () => {
  const store = createMemoryBillingStore();
  const s = createSettings(store, () => T0);
  await s.get();
  assert.deepEqual(await s.set({ enforced: true }), { freeMaxLevel: 2, enforced: true });
  assert.equal((await s.get()).enforced, true);
  assert.equal(await store.getSetting('paywall_enforced'), true);
});

test('the free level cannot go below the levels whose answers ship in the app, nor above the top level', async () => {
  const s = createSettings(createMemoryBillingStore(), () => T0);
  await assert.rejects(s.set({ freeMaxLevel: LOCAL_ANSWER_MAX_LEVEL - 1 }), RangeError);
  await assert.rejects(s.set({ freeMaxLevel: MAX_LEVEL + 1 }), RangeError);
  await assert.rejects(s.set({ freeMaxLevel: 2.5 }), RangeError);
  assert.equal((await s.set({ freeMaxLevel: 3 })).freeMaxLevel, 3);
});

test('the default free level is not below the levels whose answers ship in the app (research R13)', () => {
  assert.ok(DEFAULT_SETTINGS.freeMaxLevel >= LOCAL_ANSWER_MAX_LEVEL);
});

test('test users: none by default, stored ids read back, junk ignored, cache dropped on set', async () => {
  const store = createMemoryBillingStore();
  const s = createSettings(store, () => T0);
  assert.deepEqual(await s.testUsers(), []);
  assert.deepEqual(await s.setTestUsers(['u1', 'u2']), ['u1', 'u2']);
  assert.deepEqual(await s.testUsers(), ['u1', 'u2']);
  await store.setSetting('paywall_test_users', 'nope', T0);
  assert.deepEqual(await createSettings(store, () => T0).testUsers(), []);
  await store.setSetting('paywall_test_users', ['ok', 5, null], T0);
  assert.deepEqual(await createSettings(store, () => T0).testUsers(), ['ok']);
});
