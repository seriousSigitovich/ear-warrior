// Spec 025: POST /api/billing/revenuecat — what Google Play says about a subscription, relayed by RevenueCat.
// Authorised by a fixed `Authorization` header (REVENUECAT_WEBHOOK_AUTH) that RevenueCat sends with every call.
// Idempotent on the event id: RevenueCat retries failed calls and may rarely deliver one twice. The entitlement is
// updated before the event is recorded, and an event older than the row's last update changes nothing, so a retry or a
// late delivery can neither undo a newer state nor be lost when the first attempt failed half-way.
import type { FastifyInstance } from 'fastify';
import { safeEqual } from '../admin/basicAuth.js';
import type { AuthStore } from '../auth/store.js';
import { foldStoreEvent } from '../billing/entitlement.js';
import { parseWebhook } from '../billing/revenuecat.js';
import type { BillingStore } from '../billing/store.js';

export interface WebhookDeps {
  auth: AuthStore;
  store: BillingStore;
  /** The expected `Authorization` value; defaults to REVENUECAT_WEBHOOK_AUTH. Without one the route answers 404. */
  secret?: string;
  now?: () => Date;
}

export function registerRevenueCatWebhook(app: FastifyInstance, deps: WebhookDeps): void {
  const { auth, store, now = () => new Date() } = deps;

  app.post('/api/billing/revenuecat', async (req, reply) => {
    const secret = deps.secret ?? process.env.REVENUECAT_WEBHOOK_AUTH;
    if (!secret) return reply.status(404).send({ ok: false, error: 'not_found' });
    if (!safeEqual(req.headers.authorization ?? '', secret)) return reply.status(401).send({ ok: false, error: 'unauthorized' });

    const parsed = parseWebhook(req.body);
    if (!parsed.ok) return reply.status(400).send({ ok: false, error: 'bad_request' });

    try {
      // Only an account of ours can be Pro; any other id the store knew is recorded and grants nothing.
      const known = await auth.userExists(parsed.event.userId ?? '');
      const event = { ...parsed.event, userId: known ? parsed.event.userId : null };
      if (event.userId) {
        const current = await store.entitlement(event.userId, 'store');
        const next = foldStoreEvent(current, event);
        if (next && next !== current) await store.putEntitlement(next);
      }
      const recorded = await store.insertStoreEvent(event, now());
      return recorded ? { ok: true } : { ok: true, duplicate: true };
    } catch (err) {
      req.log.error({ err: (err as Error).message, event: parsed.event.eventId }, 'revenuecat webhook failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' }); // not 200: RevenueCat retries
    }
  });
}
