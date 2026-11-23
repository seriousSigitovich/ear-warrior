// Spec 025:
//   GET  /api/entitlement          whether this account is Pro, and the switches the app needs to draw itself.
//   POST /api/entitlement/refresh  asks RevenueCat for the account's state right now (after a purchase or a restore),
//                                  so Pro unlocks in seconds without waiting for the webhook.
// The app also passes `user_id` to the payment SDK as the customer id. The answer is the real state even while the
// paywall is not enforced; the app treats everyone as Pro while `enforced` is false.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthStore } from '../auth/store.js';
import { hashToken, parseBearer } from '../auth/tokens.js';
import type { Access } from '../billing/access.js';
import { isPro, viewOf } from '../billing/entitlement.js';
import { createWindowLimiter } from '../billing/rateLimit.js';
import { entitlementFromSubscriber, type RevenueCatClient } from '../billing/revenuecat.js';
import type { BillingStore } from '../billing/store.js';

export interface EntitlementDeps {
  auth: AuthStore;
  store: BillingStore;
  access: Access;
  /** Without it the refresh answers 503 (no secret key configured). */
  revenuecat?: RevenueCatClient;
  now?: () => Date;
}

export function registerEntitlement(app: FastifyInstance, deps: EntitlementDeps): void {
  const { auth, store, access, revenuecat, now = () => new Date() } = deps;
  const limiter = createWindowLimiter(10, 60_000, now);

  async function userOf(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const token = parseBearer(req.headers.authorization);
    const info = token ? await auth.sessionByToken(hashToken(token)) : null;
    if (!info) {
      void reply.status(401).send({ ok: false, error: 'invalid_session' });
      return null;
    }
    return info.userId;
  }

  async function bodyFor(userId: string) {
    const [rows, settings] = await Promise.all([store.entitlementsOf(userId), access.settingsFor(userId)]);
    const v = viewOf(rows, now());
    return {
      ok: true,
      user_id: userId,
      pro: v.pro,
      status: v.status,
      plan: v.plan,
      expires_at: v.expiresAt ? v.expiresAt.toISOString() : null,
      will_renew: v.willRenew,
      free_max_level: settings.freeMaxLevel,
      enforced: settings.enforced,
    };
  }

  app.get('/api/entitlement', async (req, reply) => {
    const userId = await userOf(req, reply);
    if (!userId) return reply;
    try {
      return await bodyFor(userId);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'entitlement failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' });
    }
  });

  app.post('/api/entitlement/refresh', async (req, reply) => {
    const userId = await userOf(req, reply);
    if (!userId) return reply;
    if (!revenuecat) return reply.status(503).send({ ok: false, error: 'not_configured' });
    if (!limiter.take(userId)) return reply.status(429).send({ ok: false, error: 'rate_limited' });
    try {
      const t = now();
      const fresh = entitlementFromSubscriber(userId, await revenuecat.fetchSubscriber(userId), t);
      const current = await store.entitlement(userId, 'store');
      if (fresh) {
        await store.putEntitlement(fresh); // RevenueCat is the truth about the store
      } else if (current && isPro([current], t)) {
        await store.putEntitlement({ ...current, status: 'expired', willRenew: false, expiresAt: t, updatedAt: t }); // it no longer knows it
      }
      return await bodyFor(userId);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'entitlement refresh failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' });
    }
  });
}
