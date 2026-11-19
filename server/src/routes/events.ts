// POST /api/events -> inserts one anonymous product event into `app_events` (closed-beta analytics).
// No audio, no PII (device_id is a random per-install id). Insert-only, like /api/attempts.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db/client.js';
import { appEvents } from '../db/schema.js';

/** Matches AppEventName on the client (src/services/logging/eventLog.ts). Deploy before the app sends a new one. */
export const EVENT_NAMES = [
  'app_open',
  'app_resume',
  'app_background',
  'screen_view',
  'onboarding_step',
  'onboarding_done',
  'signin_code_request',
  'signin_error',
  'signin_done',
  'signin_skip',
  'session_start',
  'melody_play',
  'melody_replay',
  'answer_start',
  'answer_check',
  'draft_on',
  'exercise_completed',
  'xp_earned',
  'rank_up',
  'mastery_unlocked',
  'daily_challenge_started',
  'daily_challenge_completed',
  'all_daily_challenges_completed',
  'streak_extended',
  'session_end',
  // Spec 025: the paywall. Deploy before the app that sends them.
  'paywall_shown',
  'paywall_dismissed',
  'plan_selected',
  'purchase_started',
  'purchase_failed',
] as const;

// Matches AppEventPayload on the client (src/services/logging/eventLog.ts).
export const EventBody = z.object({
  device_id: z.string().min(1).max(80),
  app_version: z.string().min(1).max(40),
  name: z.enum(EVENT_NAMES),
  occurred_at: z.string().datetime(),
  // Small scalars only: this is a counter bag, not a place to put free text.
  props: z
    .record(z.string().max(40), z.union([z.number(), z.string().max(80), z.boolean()]))
    .refine((p) => Object.keys(p).length <= 10, 'too many props')
    .default({}),
});

export function registerEvents(app: FastifyInstance): void {
  app.post('/api/events', async (req, reply) => {
    const parsed = EventBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: 'invalid_payload' });
    }
    const p = parsed.data;
    try {
      await db.insert(appEvents).values({
        deviceId: p.device_id,
        appVersion: p.app_version,
        name: p.name,
        occurredAt: new Date(p.occurred_at),
        props: p.props,
      });
      return reply.status(200).send({ ok: true });
    } catch (err) {
      req.log.error({ err }, 'app_events insert failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' });
    }
  });
}
