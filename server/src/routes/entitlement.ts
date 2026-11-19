// Spec 025: GET /api/entitlement — whether this account is Pro, and the switches the app needs to draw itself.
// The app also passes `user_id` to the payment SDK as the customer id. The answer is the real state even while the
// paywall is not enforced; the app treats everyone as Pro while `enforced` is false.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthStore } from '../auth/store.js';
import { hashToken, parseBearer } from '../auth/tokens.js';
import type { Access } from '../billing/access.js';
import { viewOf } from '../billing/entitlement.js';
import type { BillingStore } from '../billing/store.js';

export interface EntitlementDeps {
  auth: AuthStore;
  store: BillingStore;
  access: Access;
  now?: () => Date;
}

export function registerEntitlement(app: FastifyInstance, deps: EntitlementDeps): void {
  const { auth, store, access, now = () => new Date() } = deps;

  async function userOf(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const token = parseBearer(req.headers.authorization);
    const info = token ? await auth.sessionByToken(hashToken(token)) : null;
    if (!info) {
      void reply.status(401).send({ ok: false, error: 'invalid_session' });
      return null;
    }
    return info.userId;
  }

  app.get('/api/entitlement', async (req, reply) => {
    const userId = await userOf(req, reply);
    if (!userId) return reply;
    try {
      const [rows, settings] = await Promise.all([store.entitlementsOf(userId), access.settings()]);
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
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'entitlement failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' });
    }
  });
}
