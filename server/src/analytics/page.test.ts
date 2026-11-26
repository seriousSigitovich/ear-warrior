// The rendered analytics page: totals, filters, escaping, sorting, from hand-built people (no database).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, device } from './fixtures.js';
import type { StoreEvent } from '../billing/entitlement.js';
import { buildUsers } from './model.js';
import type { PaymentsInput, PaywallEvent } from './payments.js';
import { DEFAULT_VIEW, parseView, renderAnalyticsPage } from './page.js';

const NOW = new Date('2026-11-18T12:00:00Z');
const users = () =>
  buildUsers({
    devices: [
      device({ deviceId: 'dev_anna', userId: 'u-1', appVersion: '0.1.0', firstAt: new Date('2026-11-15T10:00:00Z'), practiceOpened: true, melodyPlayed: true, answers: 4, correct: 3, attempts: 4, attemptsCorrect: 3, days: 3, lastAt: new Date('2026-11-18T10:00:00Z'), signedIn: true }),
      device({ deviceId: 'dev_guest00', appVersion: '0.0.9', onboardingStep: 2, leftScreen: 'onboarding', lastAt: new Date('2026-11-05T10:00:00Z'), firstAt: new Date('2026-11-05T09:00:00Z') }),
    ],
    accounts: [account({ xp: 1240, phrasesPassed: 2, phraseChecks: 5 })],
    tunes: [{ userId: 'u-1', tuneId: 'greensleeves', checks: 5, passed: 2 }],
  });

test('renders totals, funnel, a row per person with their card', () => {
  const html = renderAnalyticsPage(users(), NOW);
  assert.match(html, /<title>Аналитика/);
  assert.match(html, /Пользователей<\/span><b>2<\/b><span class="muted small">1 с почтой/);
  assert.match(html, /Воронка первого запуска · 2 чел\./);
  assert.match(html, /anna@x\.co/);
  assert.match(html, /Гость dev_gues/);
  assert.match(html, /greensleeves \(5\)/);
  assert.match(html, /XP: 1240/);
  assert.equal((html.match(/<tr class="u">/g) ?? []).length, 2);
  assert.equal((html.match(/<tr class="more" hidden>/g) ?? []).length, 2);
});

test('emails and typed text are escaped', () => {
  const evil = buildUsers({ devices: [device({ userId: 'u-1' })], accounts: [account({ email: '<img src=x onerror=alert(1)>@x.co' })], tunes: [] });
  const html = renderAnalyticsPage(evil, NOW);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(html.includes('&lt;img src=x'));
  const searched = renderAnalyticsPage(evil, NOW, { ...DEFAULT_VIEW, q: '"><script>' });
  assert.ok(!searched.includes('"><script>'));
  assert.ok(searched.includes('&quot;&gt;&lt;script&gt;'));
});

test('filters narrow the table, the cohort narrows the totals too', () => {
  const guests = renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, who: 'guests' });
  assert.ok(!guests.includes('anna@x.co'));
  assert.match(guests, /Пользователи · 1 из 2/);
  const v = renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, version: '0.0.9' });
  assert.match(v, /Пользователей<\/span><b>1<\/b>/);
  const week = renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, period: '7d' });
  assert.match(week, /Пользователей<\/span><b>1<\/b>/);
  const q = renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, q: 'ANNA' });
  assert.match(q, /Пользователи · 1 из 2/);
});

test('sorting by XP puts the richest first; the empty state shows with no people', () => {
  const html = renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, sort: 'xp' });
  assert.ok(html.indexOf('anna@x.co') < html.indexOf('Гость dev_gues'));
  assert.match(renderAnalyticsPage([], NOW), /Пока нет данных/);
});

test('parseView accepts only known values', () => {
  assert.deepEqual(parseView({ sort: 'drop table', who: 'x', period: 'y', version: 5, q: '  hi ' }), { ...DEFAULT_VIEW, q: 'hi' });
  assert.deepEqual(parseView({ sort: 'xp', who: 'cooled', period: '7d', version: '0.1.0' }), { sort: 'xp', who: 'cooled', period: '7d', version: '0.1.0', q: '' });
});

test('before the server has any XP, the app’s own count is shown with a star and still sorts', () => {
  const people = buildUsers({
    devices: [device({ deviceId: 'dev_old', userId: 'u-2' }), device({ deviceId: 'dev_new', userId: 'u-1' })],
    accounts: [account({ userId: 'u-1', email: 'new@x.co', xp: 10 }), account({ userId: 'u-2', email: 'old@x.co', oldXp: 300, legacyTunes: [{ tuneId: 'sailor', phrase: 2, phrases: 4 }] })],
    tunes: [],
  });
  const html = renderAnalyticsPage(people, NOW, { ...DEFAULT_VIEW, sort: 'xp' });
  assert.match(html, /<td>300\*<\/td>/);
  assert.match(html, /<td>10<\/td>/);
  assert.match(html, /sailor \(2 из 4 фр\.\)/);
  assert.ok(html.indexOf('old@x.co') < html.indexOf('new@x.co'));
});

// ---- Payments section (spec 025, T063) ----

const pay = (over: Partial<PaymentsInput> = {}): PaymentsInput => ({ paywall: [], store: [], excludeUsers: [], ...over });
const shown = (deviceId: string, reason: string, name: PaywallEvent['name'] = 'paywall_shown'): PaywallEvent => ({ name, deviceId, occurredAt: new Date('2026-11-17T10:00:00Z'), reason, plan: null, why: null });
const sale = (over: Partial<StoreEvent> = {}): StoreEvent => ({
  eventId: `s${Math.random()}`,
  userId: 'u-1',
  type: 'purchase',
  plan: 'monthly',
  priceMicros: null,
  currency: null,
  priceUsdMicros: 5_400_000,
  isTrial: false,
  occurredAt: new Date('2026-11-17T10:00:00Z'),
  expiresAt: null,
  sandbox: false,
  ...over,
});

test('without payments data the page has no Payments section', () => {
  assert.ok(!renderAnalyticsPage(users(), NOW).includes('Платежи'));
});

test('no paywall events yet: the empty state', () => {
  const html = renderAnalyticsPage(users(), NOW, DEFAULT_VIEW, undefined, pay());
  assert.match(html, /<h3>Платежи/);
  assert.match(html, /Пока нет событий пейвола/);
});

test('Payments shows the funnel, reasons, store events and revenue', () => {
  const html = renderAnalyticsPage(
    users(),
    NOW,
    DEFAULT_VIEW,
    undefined,
    pay({
      paywall: [shown('a', 'level_finished'), shown('a', 'level_finished', 'paywall_dismissed'), shown('b', 'locked_level'), { ...shown('b', ''), name: 'plan_selected', plan: 'monthly' }],
      store: [sale(), sale({ type: 'refund', priceUsdMicros: -5_400_000 }), sale({ type: 'purchase', plan: 'yearly', priceUsdMicros: 43_200_000 })],
    }),
  );
  assert.match(html, /Показан пейвол<\/td><td class="l"><span class="bar"[^>]*><\/span>2/);
  assert.match(html, /level_finished/);
  assert.match(html, /locked_level/);
  assert.match(html, /Выручка<\/span><b>\$43\.20/);
  assert.match(html, /Возврат/);
  assert.ok(!html.includes('Пока нет событий пейвола'));
});

test('Payments follows the period control: 7d drops older events', () => {
  const old = { ...shown('z', 'locked_level'), occurredAt: new Date('2026-09-01T10:00:00Z') };
  const input = pay({ paywall: [old, shown('a', 'level_finished')] });
  assert.match(renderAnalyticsPage(users(), NOW, DEFAULT_VIEW, undefined, input), /locked_level/);
  assert.ok(!renderAnalyticsPage(users(), NOW, { ...DEFAULT_VIEW, period: '7d' }, undefined, input).includes('locked_level'));
});

test('a reason or plan typed by a client is escaped', () => {
  const html = renderAnalyticsPage(users(), NOW, DEFAULT_VIEW, undefined, pay({ paywall: [shown('a', '<script>alert(1)</script>')] }));
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;script&gt;alert(1)'));
});

test('trial conversion and sandbox note', () => {
  const html = renderAnalyticsPage(
    users(),
    NOW,
    DEFAULT_VIEW,
    undefined,
    pay({
      store: [
        sale({ type: 'trial_started', plan: 'yearly', userId: 'u-9', occurredAt: new Date('2026-11-01T10:00:00Z') }),
        sale({ type: 'renewal', plan: 'yearly', userId: 'u-9', occurredAt: new Date('2026-11-08T10:00:00Z') }),
        sale({ sandbox: true }),
      ],
    }),
  );
  assert.match(html, /Триал → оплата<\/span><b>100 %/);
  assert.match(html, /тестовых покупок: 1/);
});
