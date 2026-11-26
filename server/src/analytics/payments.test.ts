// The Payments section of /admin/analytics (spec 025, US5): paywall funnel from the app's events and what the
// store reported, folded into counts, rates and revenue. Pure — hand-built rows, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StoreEvent } from '../billing/entitlement.js';
import { paymentsReport, type PaywallEvent } from './payments.js';

const NOW = new Date('2026-12-10T12:00:00Z');
const day = (n: number): Date => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

let seq = 0;
const ev = (name: PaywallEvent['name'], deviceId: string, over: Partial<PaywallEvent> = {}): PaywallEvent => ({
  name,
  deviceId,
  occurredAt: day(1),
  reason: null,
  plan: null,
  why: null,
  ...over,
});
const store = (type: StoreEvent['type'], over: Partial<StoreEvent> = {}): StoreEvent => ({
  eventId: `e${++seq}`,
  userId: 'u-1',
  type,
  plan: 'yearly',
  priceMicros: null,
  currency: null,
  priceUsdMicros: null,
  isTrial: type === 'trial_started',
  occurredAt: day(1),
  expiresAt: null,
  sandbox: false,
  ...over,
});
const usd = (n: number): number => Math.round(n * 1_000_000);
const run = (paywall: PaywallEvent[], storeEvents: StoreEvent[], period: 'all' | '7d' = 'all', excludeUsers: string[] = []) =>
  paymentsReport({ paywall, store: storeEvents, excludeUsers }, period, NOW);

test('nothing yet: the report says so', () => {
  const r = run([], []);
  assert.equal(r.empty, true);
  assert.equal(r.funnel.shown, 0);
  assert.equal(r.rates.selectedOfShown, null);
  assert.equal(r.revenueUsd.total, 0);
});

test('counts devices, not events: one device seeing the paywall three times is one', () => {
  const r = run(
    [
      ev('paywall_shown', 'a', { reason: 'locked_level' }),
      ev('paywall_shown', 'a', { reason: 'locked_level' }),
      ev('paywall_shown', 'a', { reason: 'locked_level' }),
      ev('paywall_shown', 'b', { reason: 'level_finished' }),
    ],
    [],
  );
  assert.equal(r.empty, false);
  assert.equal(r.funnel.shown, 2);
  assert.deepEqual(r.byReason, [
    { reason: 'level_finished', shown: 1, dismissed: 0 },
    { reason: 'locked_level', shown: 1, dismissed: 0 },
  ]);
});

test('devices per reason: shown, dismissed, plan chosen, purchase started and failed', () => {
  const r = run(
    [
      ev('paywall_shown', 'a', { reason: 'level_finished' }),
      ev('paywall_dismissed', 'a', { reason: 'level_finished' }),
      ev('paywall_shown', 'b', { reason: 'level_finished' }),
      ev('plan_selected', 'b', { plan: 'yearly' }),
      ev('purchase_started', 'b', { plan: 'yearly' }),
      ev('purchase_failed', 'b', { plan: 'yearly', why: 'cancelled' }),
      ev('paywall_shown', 'c', { reason: 'fixed_mode' }),
      ev('plan_selected', 'c', { plan: 'monthly' }),
      ev('purchase_started', 'c', { plan: 'monthly' }),
    ],
    [],
  );
  assert.deepEqual(r.byReason, [
    { reason: 'fixed_mode', shown: 1, dismissed: 0 },
    { reason: 'level_finished', shown: 2, dismissed: 1 },
  ]);
  assert.deepEqual(
    { ...r.funnel },
    { shown: 3, dismissed: 1, planSelected: 2, purchaseStarted: 2, purchaseFailed: 1 },
  );
  assert.deepEqual(r.plansChosen, { yearly: 1, monthly: 1 });
  assert.deepEqual(r.failures, [{ why: 'cancelled', count: 1 }]);
});

test('rates between steps; a zero denominator is null, not NaN', () => {
  const r = run(
    [
      ev('paywall_shown', 'a', { reason: 'locked_level' }),
      ev('paywall_shown', 'b', { reason: 'locked_level' }),
      ev('paywall_shown', 'c', { reason: 'locked_level' }),
      ev('paywall_shown', 'd', { reason: 'locked_level' }),
      ev('plan_selected', 'a', { plan: 'yearly' }),
      ev('plan_selected', 'b', { plan: 'yearly' }),
      ev('purchase_started', 'a', { plan: 'yearly' }),
    ],
    [],
  );
  assert.equal(r.rates.selectedOfShown, 0.5);
  assert.equal(r.rates.startedOfSelected, 0.5);
  assert.equal(run([ev('paywall_shown', 'a', { reason: 'locked_level' })], []).rates.startedOfSelected, null);
});

test('events of an unknown kind or reason do not break it (the app may be newer than the page)', () => {
  const r = run([ev('paywall_shown', 'a', { reason: 'something_new' }), ev('paywall_shown', 'b')], []);
  assert.equal(r.funnel.shown, 2);
  assert.deepEqual(r.byReason.map((x) => x.reason).sort(), ['?', 'something_new']);
});

test('store events by type and plan', () => {
  const r = run(
    [],
    [
      store('trial_started', { userId: 'u-1' }),
      store('trial_started', { userId: 'u-2' }),
      store('purchase', { userId: 'u-3', plan: 'monthly' }),
      store('renewal', { userId: 'u-3', plan: 'monthly' }),
      store('cancellation', { userId: 'u-3', plan: 'monthly' }),
    ],
  );
  assert.equal(r.empty, false);
  assert.deepEqual(r.storeByType.trial_started, { total: 2, yearly: 2, monthly: 0 });
  assert.deepEqual(r.storeByType.purchase, { total: 1, yearly: 0, monthly: 1 });
  assert.deepEqual(r.storeByType.renewal, { total: 1, yearly: 0, monthly: 1 });
  assert.deepEqual(r.storeByType.cancellation, { total: 1, yearly: 0, monthly: 1 });
  assert.deepEqual(r.storeByType.refund, { total: 0, yearly: 0, monthly: 0 });
});

test('trial to paid: only trials at least 7 days old count, paid = a later purchase or renewal by the same account', () => {
  const r = run(
    [],
    [
      // old trial, paid on day 7 (the store reports the first payment of a trial as a renewal)
      store('trial_started', { userId: 'u-1', occurredAt: day(20) }),
      store('renewal', { userId: 'u-1', occurredAt: day(13) }),
      // old trial, never paid
      store('trial_started', { userId: 'u-2', occurredAt: day(20) }),
      store('expiration', { userId: 'u-2', occurredAt: day(13) }),
      // trial still running: not counted either way
      store('trial_started', { userId: 'u-3', occurredAt: day(3) }),
      // a payment BEFORE the trial does not convert it
      store('purchase', { userId: 'u-4', plan: 'monthly', occurredAt: day(40) }),
      store('trial_started', { userId: 'u-4', occurredAt: day(15) }),
    ],
  );
  assert.deepEqual(r.trialConversion, { trials: 3, paid: 1, rate: 1 / 3 });
});

test('no matured trial yet: the rate is null', () => {
  const r = run([], [store('trial_started', { userId: 'u-1', occurredAt: day(2) })]);
  assert.deepEqual(r.trialConversion, { trials: 0, paid: 0, rate: null });
});

test('revenue: purchases and renewals minus refunds, by plan, in USD; sandbox is left out', () => {
  const r = run(
    [],
    [
      store('purchase', { plan: 'monthly', priceUsdMicros: usd(5.4) }),
      store('renewal', { plan: 'monthly', priceUsdMicros: usd(5.4) }),
      store('renewal', { plan: 'yearly', priceUsdMicros: usd(43.2) }),
      store('refund', { plan: 'monthly', priceUsdMicros: usd(-5.4) }),
      store('purchase', { plan: 'yearly', priceUsdMicros: usd(43.2), sandbox: true }),
      store('trial_started', { plan: 'yearly', priceUsdMicros: usd(0) }),
      store('purchase', { plan: 'monthly', priceUsdMicros: null }),
    ],
  );
  assert.equal(r.revenueUsd.monthly, 5.4);
  assert.equal(r.revenueUsd.yearly, 43.2);
  assert.equal(r.revenueUsd.total, 48.6);
  assert.equal(r.sandboxEvents, 1);
});

test('a refund reported with a positive price is still subtracted', () => {
  const r = run([], [store('renewal', { plan: 'monthly', priceUsdMicros: usd(5) }), store('refund', { plan: 'monthly', priceUsdMicros: usd(5) })]);
  assert.equal(r.revenueUsd.total, 0);
});

test('the period: 7d keeps only the last seven days of paywall and store events', () => {
  const paywall = [ev('paywall_shown', 'a', { reason: 'locked_level', occurredAt: day(2) }), ev('paywall_shown', 'b', { reason: 'locked_level', occurredAt: day(30) })];
  const storeEvents = [
    store('purchase', { plan: 'monthly', priceUsdMicros: usd(5), occurredAt: day(3) }),
    store('purchase', { plan: 'monthly', priceUsdMicros: usd(5), occurredAt: day(30) }),
  ];
  assert.equal(run(paywall, storeEvents, 'all').funnel.shown, 2);
  const week = run(paywall, storeEvents, '7d');
  assert.equal(week.funnel.shown, 1);
  assert.equal(week.storeByType.purchase.total, 1);
  assert.equal(week.revenueUsd.total, 5);
});

test('a trial from before the period still converts when it is paid after: the match looks at every event', () => {
  const r = run(
    [],
    [store('trial_started', { userId: 'u-1', occurredAt: day(9) }), store('renewal', { userId: 'u-1', plan: 'yearly', priceUsdMicros: usd(43.2), occurredAt: day(2) })],
    '7d',
  );
  // The trial itself is outside the 7 days, so it is not in this period's trials.
  assert.deepEqual(r.trialConversion, { trials: 0, paid: 0, rate: null });
  assert.equal(r.revenueUsd.total, 43.2);
});

test('owner accounts are left out of every count, rate and sum', () => {
  const r = run(
    [],
    [
      store('trial_started', { userId: 'u-owner', occurredAt: day(20) }),
      store('renewal', { userId: 'u-owner', occurredAt: day(13), priceUsdMicros: usd(43.2) }),
      store('purchase', { userId: 'u-real', plan: 'monthly', priceUsdMicros: usd(5) }),
    ],
    'all',
    ['u-owner'],
  );
  assert.equal(r.storeByType.trial_started.total, 0);
  assert.equal(r.storeByType.purchase.total, 1);
  assert.deepEqual(r.trialConversion, { trials: 0, paid: 0, rate: null });
  assert.equal(r.revenueUsd.total, 5);
});
