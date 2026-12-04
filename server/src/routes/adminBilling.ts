// Spec 025 FR-013, plan D2/D3: the owner's tools for Pro — grant or revoke it for an account with a reason, grant it to the
// closed-beta testers in one go, and change the two switches (the highest free level, whether the paywall is enforced).
// Same Basic auth and same-origin guard as the other /admin routes.
//
//   GET  /admin/billing                the page
//   POST /admin/billing/grant          { user_id | email, reason, until? }
//   POST /admin/billing/revoke         { user_id | email, reason }
//   POST /admin/billing/grant-beta     { before, until? }   ?dry_run=0 writes; the default only counts
//   POST /admin/billing/beta-emails    { emails: [...], until? }  ?dry_run=0 saves the list and grants existing accounts now;
//                                      any other listed email becomes Pro at its first sign-in (the default only counts)
//   GET  /admin/billing/settings       the switches
//   POST /admin/billing/settings       { free_max_level?, paywall_enforced? }
//   GET  /admin/billing/test-users     accounts the limits apply to while the global switch is off
//   POST /admin/billing/test-users     { emails: [...] } replaces the list (unknown email → 404, nothing changes)
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authorize } from '../admin/basicAuth.js';
import { adminNav } from '../admin/nav.js';
import type { AuthStore } from '../auth/store.js';
import { normalizeEmail } from '../auth/email.js';
import { grantByOwner, revokeByOwner } from '../billing/entitlement.js';
import { setPending } from '../billing/pendingBeta.js';
import type { Settings } from '../billing/settings.js';
import type { BillingStore } from '../billing/store.js';
import type { LedgerStore } from '../progress/ledger.js';
import { CSS } from '../social/page.js';

export interface AdminBillingDeps {
  auth: AuthStore;
  billing: BillingStore;
  ledger: LedgerStore;
  settings: Settings;
  now?: () => Date;
}

const Who = z.object({ user_id: z.string().uuid().optional(), email: z.string().email().max(320).optional() });
const Reason = z.string().trim().min(1).max(100);
const Until = z.string().datetime().nullable().optional();
const GrantBody = Who.extend({ reason: Reason, until: Until });
const RevokeBody = Who.extend({ reason: Reason });
const BetaBody = z.object({ before: z.string().datetime(), until: Until });
const BetaEmailsBody = z.object({ emails: z.array(z.string().email().max(320)).min(1).max(2000), until: Until });
const TestUsersBody = z.object({ emails: z.array(z.string().email().max(320)).max(50) });
const SettingsBody = z
  .object({ free_max_level: z.number().int().optional(), paywall_enforced: z.boolean().optional() })
  .refine((b) => b.free_max_level !== undefined || b.paywall_enforced !== undefined, 'nothing to change');

/** The settings are cached for a minute in each server instance, so a change reaches every instance within that. */
const CACHE_S = 60;

export function renderBillingPage(s: { freeMaxLevel: number; enforced: boolean }, testUsers = 0): string {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Pro — Ear Warrior</title><style>${CSS}form{margin:0 0 22px;display:grid;gap:8px;max-width:420px}label{display:grid;gap:4px;font-size:13px}input{padding:8px}</style></head><body><main>
<header><h1>Pro · Ear Warrior</h1>${adminNav('/admin/billing')}</header>
<p id="msg" class="msg" role="status"></p>
<h2>Лимиты</h2>
<p class="muted small">Сейчас: бесплатно до уровня <b>${s.freeMaxLevel}</b>, лимиты ${s.enforced ? '<b>включены</b>' : '<b>выключены</b> (все как Pro)'}. Изменение доходит до всех серверов за ${CACHE_S} секунд.</p>
<form data-url="/admin/billing/settings"><label>Бесплатно до уровня (≥ 2)<input name="free_max_level" type="number" min="2" max="9" value="${s.freeMaxLevel}"></label>
<label><span><input name="paywall_enforced" type="checkbox" ${s.enforced ? 'checked' : ''}> paywall_enforced: включить лимиты</span></label><button class="primary" type="submit">Сохранить</button></form>
<h2>Тестовый режим лимитов</h2>
<p class="muted small">Лимиты работают только для этих аккаунтов, даже пока общий переключатель выключен. Сейчас аккаунтов: <b>${testUsers}</b>. Аккаунт должен уже существовать (войти в приложение с этой почтой). Список заменяется целиком; пусто = выключено.</p>
<form data-url="/admin/billing/test-users"><label>Почты через запятую<input name="emails"></label><button class="primary" type="submit">Сохранить</button></form>
<h2>Выдать Pro</h2>
<form data-url="/admin/billing/grant"><label>Почта или id аккаунта<input name="who" required></label><label>Причина<input name="reason" required maxlength="100"></label><label>До (дата, пусто = без конца)<input name="until" type="date"></label><button class="primary" type="submit">Выдать</button></form>
<h2>Отозвать выданный Pro</h2>
<form data-url="/admin/billing/revoke"><label>Почта или id аккаунта<input name="who" required></label><label>Причина<input name="reason" required maxlength="100"></label><button type="submit">Отозвать</button></form>
<h2>Pro бета-тестерам (grant-beta)</h2>
<p class="muted small">Аккаунтам, созданным до даты, с почтой или хотя бы одной сыгранной фразой. Сначала «Посчитать» (ничего не пишет), потом «Выдать».</p>
<form data-url="/admin/billing/grant-beta"><label>Созданные до (дата)<input name="before" type="date" required></label><label>Pro до (дата, пусто = без конца)<input name="until" type="date"></label><button type="submit" data-dry="1">Посчитать</button> <button class="primary" type="submit" data-dry="0">Выдать</button></form>
<script>
const msg = document.getElementById('msg');
const iso = (d) => (d ? new Date(d + 'T23:59:59Z').toISOString() : null);
for (const f of document.querySelectorAll('form[data-url]')) f.addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = Object.fromEntries(new FormData(f));
  const url = f.dataset.url;
  let body = {}; let q = '';
  if (url.endsWith('test-users')) body = { emails: v.emails.split(',').map((x) => x.trim()).filter(Boolean) };
  else if (url.endsWith('settings')) body = { free_max_level: Number(v.free_max_level), paywall_enforced: f.elements.paywall_enforced.checked };
  else if (url.endsWith('grant-beta')) { body = { before: iso(v.before), until: iso(v.until) }; q = '?dry_run=' + (e.submitter && e.submitter.dataset.dry === '0' ? '0' : '1'); }
  else { body = { reason: v.reason, [v.who.includes('@') ? 'email' : 'user_id']: v.who.trim() }; if (url.endsWith('grant')) body.until = iso(v.until); }
  const res = await fetch(url + q, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  msg.textContent = res.status + ' ' + (await res.text());
});
</script>
</main></body></html>`;
}

export function registerAdminBilling(app: FastifyInstance, deps: AdminBillingDeps): void {
  const { auth, billing, ledger, settings, now = () => new Date() } = deps;

  /** The owner's call: admin login, and a browser post from another site is refused. */
  function guard(req: FastifyRequest, reply: FastifyReply): boolean {
    if (!authorize(req, reply)) return false;
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) {
      void reply.status(403).send({ ok: false, error: 'cross_origin' });
      return false;
    }
    return true;
  }

  /** The account a call names: its id, or null (with the reply sent) when it is unknown. */
  async function resolve(who: z.infer<typeof Who>, reply: FastifyReply): Promise<string | null> {
    const id = who.user_id ?? (who.email ? await auth.userIdByEmail(who.email) : null);
    if (!id || !(await auth.userExists(id))) {
      void reply.status(404).send({ ok: false, error: 'unknown_user' });
      return null;
    }
    return id;
  }

  const view = (s: { freeMaxLevel: number; enforced: boolean }) => ({ ok: true, free_max_level: s.freeMaxLevel, paywall_enforced: s.enforced, takes_effect_within_s: CACHE_S });

  app.get('/admin/billing', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return reply.header('cache-control', 'no-store').type('text/html; charset=utf-8').send(renderBillingPage(await settings.get(), (await settings.testUsers()).length));
  });

  app.get('/admin/billing/settings', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return view(await settings.get());
  });

  app.post('/admin/billing/settings', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = SettingsBody.safeParse(req.body ?? {});
    if (!body.success) return reply.status(400).send({ ok: false, error: 'bad_request' });
    try {
      return view(await settings.set({ freeMaxLevel: body.data.free_max_level, enforced: body.data.paywall_enforced }));
    } catch (err) {
      if (err instanceof RangeError) return reply.status(422).send({ ok: false, error: 'invalid_setting', message: err.message });
      throw err;
    }
  });

  app.get('/admin/billing/test-users', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    return { ok: true, user_ids: await settings.testUsers(), takes_effect_within_s: CACHE_S };
  });

  app.post('/admin/billing/test-users', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = TestUsersBody.safeParse(req.body ?? {});
    if (!body.success) return reply.status(400).send({ ok: false, error: 'bad_request' });
    const ids: string[] = [];
    for (const email of body.data.emails) {
      const id = await auth.userIdByEmail(email);
      if (!id) return reply.status(404).send({ ok: false, error: 'unknown_user', email });
      if (!ids.includes(id)) ids.push(id);
    }
    return { ok: true, user_ids: await settings.setTestUsers(ids), takes_effect_within_s: CACHE_S };
  });

  app.post('/admin/billing/grant', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = GrantBody.safeParse(req.body ?? {});
    if (!body.success || (!body.data.user_id && !body.data.email)) return reply.status(400).send({ ok: false, error: 'bad_request' });
    const userId = await resolve(body.data, reply);
    if (!userId) return reply;
    const until = body.data.until ? new Date(body.data.until) : null;
    await billing.putEntitlement(grantByOwner({ userId, reason: body.data.reason, until, now: now() }));
    return { ok: true, user_id: userId, expires_at: until ? until.toISOString() : null };
  });

  app.post('/admin/billing/revoke', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = RevokeBody.safeParse(req.body ?? {});
    if (!body.success || (!body.data.user_id && !body.data.email)) return reply.status(400).send({ ok: false, error: 'bad_request' });
    const userId = await resolve(body.data, reply);
    if (!userId) return reply;
    const grant = await billing.entitlement(userId, 'owner');
    if (!grant) return reply.status(404).send({ ok: false, error: 'no_grant' });
    await billing.putEntitlement(revokeByOwner(grant, body.data.reason, now()));
    return { ok: true, user_id: userId };
  });

  // Plan D2: Pro for the closed-beta testers, who have had every level so far. An account counts when it was created before
  // `before` and has an email or has played a phrase — an install that never did anything (a store robot) does not.
  app.post('/admin/billing/grant-beta', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = BetaBody.safeParse(req.body ?? {});
    if (!body.success) return reply.status(400).send({ ok: false, error: 'bad_request' });
    const dryRun = (req.query as { dry_run?: string }).dry_run !== '0';
    const until = body.data.until ? new Date(body.data.until) : null;
    let granted = 0;
    let already = 0;
    let skipped = 0;
    for (const u of await auth.usersCreatedBefore(new Date(body.data.before))) {
      if (await billing.entitlement(u.id, 'owner')) {
        already += 1;
        continue;
      }
      const real = u.email !== null || (await ledger.phraseRecords(u.id)).length > 0;
      if (!real) {
        skipped += 1;
        continue;
      }
      granted += 1;
      if (!dryRun) await billing.putEntitlement(grantByOwner({ userId: u.id, reason: 'beta', until, now: now() }));
    }
    return { ok: true, dry_run: dryRun, granted, already, skipped };
  });

  // The landing's Android beta list: Pro to these emails, for the ones with an account now and at the first sign-in for
  // the rest. An account that already has an owner row (given or revoked) is not granted again. Counts only, no addresses.
  app.post('/admin/billing/beta-emails', async (req, reply) => {
    if (!guard(req, reply)) return reply;
    const body = BetaEmailsBody.safeParse(req.body ?? {});
    if (!body.success) return reply.status(400).send({ ok: false, error: 'bad_request' });
    const dryRun = (req.query as { dry_run?: string }).dry_run !== '0';
    const emails = [...new Set(body.data.emails.map(normalizeEmail))];
    const until = body.data.until ? new Date(body.data.until) : null;
    let existing = 0;
    let grantedNow = 0;
    for (const email of emails) {
      const id = await auth.userIdByEmail(email);
      if (!id) continue;
      existing += 1;
      if (await billing.entitlement(id, 'owner')) continue;
      grantedNow += 1;
      if (!dryRun) await billing.putEntitlement(grantByOwner({ userId: id, reason: 'beta-lead', until, now: now() }));
    }
    if (!dryRun) await setPending(billing, { emails, until: until ? until.toISOString() : null }, now());
    return { ok: true, dry_run: dryRun, listed: emails.length, existing, granted_now: grantedNow, pending: emails.length - existing };
  });
}
