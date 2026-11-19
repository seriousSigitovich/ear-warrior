// GET /api/melodies (spec 024): the catalog without answers, through Fastify's inject.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../app.js';
import { createMemoryStore } from '../auth/memoryStore.js';
import { createRecordingMailer } from '../auth/mailer.js';
import { hashToken } from '../auth/tokens.js';
import { grantByOwner } from '../billing/entitlement.js';
import { createMemoryBillingStore } from '../billing/memoryStore.js';
import { TUNES } from '../tunes/library.data.js';
import { createMemoryTuneStore } from '../tunes/memoryStore.js';
import { seedTunes } from '../tunes/seed.js';

const T0 = new Date('2026-11-16T10:00:00Z');
async function make() {
  const tunes = createMemoryTuneStore();
  await seedTunes(tunes, T0);
  for (const id of ['hotcrossbuns', 'mary', 'twinkle']) {
    await tunes.setAudio(id, { url: `https://blob.example/${id}.m4a`, sha256: id.charAt(0).repeat(64), bytes: 1000 }, T0);
    await tunes.setHidden(id, false, T0);
  }
  const billing = createMemoryBillingStore();
  return { tunes, billing, app: buildApp({ logger: false, tunes, billing }) };
}

test('lists the visible tunes without notes, no login needed', async () => {
  const { app } = await make();
  const res = await app.inject({ method: 'GET', url: '/api/melodies' });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.tunes.map((t: { id: string }) => t.id).sort(), ['hotcrossbuns', 'mary', 'twinkle']);
  assert.ok(!res.body.includes('"notes"'), 'no notes field');
  assert.ok(!/[A-G][#b]?\d:\d/.test(res.body), 'no note tokens anywhere in the response');
  assert.match(res.headers.etag as string, /^"[0-9a-f]{16}"$/);
  assert.equal(body.etag, JSON.parse(res.headers.etag as string));
});

test('hidden tunes and tunes without audio are not offered', async () => {
  const { app, tunes } = await make();
  await tunes.setHidden('mary', true, T0);
  const ids = (await app.inject({ method: 'GET', url: '/api/melodies' })).json().tunes.map((t: { id: string }) => t.id);
  assert.ok(!ids.includes('mary'));
  assert.ok(!ids.includes('london'), 'seeded without audio, never shown');
});

test('If-None-Match with the current etag answers 304 and a changed catalog answers 200', async () => {
  const { app, tunes } = await make();
  const first = await app.inject({ method: 'GET', url: '/api/melodies' });
  const etag = first.headers.etag as string;
  const same = await app.inject({ method: 'GET', url: '/api/melodies', headers: { 'if-none-match': etag } });
  assert.equal(same.statusCode, 304);
  await tunes.setAudio('mary', { url: 'https://blob.example/m2.m4a', sha256: 'e'.repeat(64), bytes: 5 }, T0);
  const changed = await app.inject({ method: 'GET', url: '/api/melodies', headers: { 'if-none-match': etag } });
  assert.equal(changed.statusCode, 200);
  assert.notEqual(changed.headers.etag, etag);
});

test('a store failure answers 502 and leaks nothing', async () => {
  const tunes = createMemoryTuneStore();
  tunes.list = async () => {
    throw new Error('db down');
  };
  const res = await buildApp({ logger: false, tunes, billing: createMemoryBillingStore() }).inject({ method: 'GET', url: '/api/melodies' });
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.json(), { ok: false, error: 'store_failed' });
});

test('only levels 1–2 carry their answer: the app grades those itself, every other tune is graded by the server alone', async () => {
  const { app, tunes } = await make();
  await tunes.setAudio('nocturne', { url: 'https://blob.example/nocturne.m4a', sha256: 'n'.repeat(64), bytes: 1000 }, T0);
  await tunes.setHidden('nocturne', false, T0);
  const list = (await app.inject({ method: 'GET', url: '/api/melodies' })).json().tunes as { id: string; answer?: number[]; phrases: number[] }[];
  for (const t of list.filter((x) => x.id !== 'nocturne')) assert.equal(t.answer?.length, t.phrases.reduce((a, b) => a + b, 0), t.id);
  assert.equal('answer' in list.find((t) => t.id === 'nocturne')!, false);
});

// ---- Spec 025: what a free learner sees once the paywall is enforced ----

const NOW = new Date('2026-11-20T10:00:00Z');
const DEV = 'dev_00000000000000000000000000000001';
const low = TUNES.find((t) => t.rank === 1)!.id;
const high = TUNES.find((t) => t.rank === 3)!.id;

async function makeEnforced() {
  const tunes = createMemoryTuneStore();
  await seedTunes(tunes, NOW);
  for (const id of [low, high]) {
    await tunes.setAudio(id, { url: `https://blob.example/${id}.m4a`, sha256: id.charAt(0).repeat(64), bytes: 1000 }, NOW);
    await tunes.setHidden(id, false, NOW);
  }
  const billing = createMemoryBillingStore();
  await billing.setSetting('paywall_enforced', true, NOW);
  const store = createMemoryStore();
  const app = buildApp({
    logger: false,
    tunes,
    billing,
    now: () => NOW,
    auth: { store, mailer: createRecordingMailer(), now: () => NOW, config: () => ({ pepper: 'p' }), randomCode: () => 1 },
  });
  const login = async (email: string, token: string) => {
    const r = await store.signIn({ email, deviceId: DEV, tokenHash: hashToken(token), now: NOW });
    return { userId: r.userId, headers: { authorization: `Bearer ${token}` } };
  };
  return { app, billing, login };
}

const byId = (res: { json(): { tunes: { id: string }[] } }, id: string) => res.json().tunes.find((t) => t.id === id) as Record<string, unknown>;

test('enforced: a request without a token gets the free view, the high tune locked without audio', async () => {
  const { app } = await makeEnforced();
  const res = await app.inject({ method: 'GET', url: '/api/melodies' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().enforced, true);
  assert.equal(res.json().free_max_level, 2);
  const hi = byId(res, high);
  assert.equal(hi.locked, true);
  assert.equal(hi.audio_url, null);
  assert.equal(hi.audio_sha256, null);
  assert.equal(hi.audio_bytes, 0);
  assert.ok(!('answer' in hi));
  const lo = byId(res, low);
  assert.equal(lo.locked, false);
  assert.equal(typeof lo.audio_url, 'string');
  assert.ok(!res.body.includes(`${high}.m4a`), 'the locked tune audio url must not be in the response');
});

test('enforced: a free account and a broken token are both the free view', async () => {
  const { app, login } = await makeEnforced();
  const { headers } = await login('free@x.co', 'tokfree');
  assert.equal(byId(await app.inject({ method: 'GET', url: '/api/melodies', headers }), high).locked, true);
  assert.equal(byId(await app.inject({ method: 'GET', url: '/api/melodies', headers: { authorization: 'Bearer nope' } }), high).locked, true);
});

test('enforced: a Pro account sees every tune unlocked with its audio', async () => {
  const { app, billing, login } = await makeEnforced();
  const { userId, headers } = await login('pro@x.co', 'tokpro');
  await billing.putEntitlement(grantByOwner({ userId, reason: 'test', until: null, now: NOW }));
  const hi = byId(await app.inject({ method: 'GET', url: '/api/melodies', headers }), high);
  assert.equal(hi.locked, false);
  assert.equal(hi.audio_url, `https://blob.example/${high}.m4a`);
});

test('enforced: the etag of a free answer is never the etag of a Pro answer, so a free cache cannot get a 304 for Pro', async () => {
  const { app, billing, login } = await makeEnforced();
  const { userId, headers } = await login('pro2@x.co', 'tokpro2');
  const free = await app.inject({ method: 'GET', url: '/api/melodies' });
  await billing.putEntitlement(grantByOwner({ userId, reason: 'test', until: null, now: NOW }));
  const pro = await app.inject({ method: 'GET', url: '/api/melodies', headers });
  assert.notEqual(free.headers.etag, pro.headers.etag);
  const stale = await app.inject({ method: 'GET', url: '/api/melodies', headers: { ...headers, 'if-none-match': free.headers.etag as string } });
  assert.equal(stale.statusCode, 200);
  assert.equal(free.headers.vary, 'authorization');
});

test('not enforced: nothing is locked and the response says so', async () => {
  const { app } = await make();
  const res = await app.inject({ method: 'GET', url: '/api/melodies' });
  assert.equal(res.json().enforced, false);
  assert.ok(res.json().tunes.every((t: { locked: boolean }) => t.locked === false));
});
