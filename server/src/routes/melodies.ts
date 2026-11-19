// GET /api/melodies (spec 024): the catalog devices download — every visible tune with its audio url and
// fingerprint, never its answer notes. Public (no login): the library is not a secret, the answers are.
// Spec 025: with an optional `Authorization`, a free learner's catalog marks the tunes above the free level `locked`
// and withholds their audio, once the paywall is enforced. `ETag` lets a device ask "has it changed?" and get an empty 304;
// it covers what the asker sees, so a free answer can never stand in for a Pro one.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AuthStore } from '../auth/store.js';
import { hashToken, parseBearer } from '../auth/tokens.js';
import type { Access } from '../billing/access.js';
import { buildCatalog } from '../tunes/catalog.js';
import type { TuneStore } from '../tunes/store.js';

export interface MelodiesDeps {
  auth: AuthStore;
  access: Access;
}

export function registerMelodies(app: FastifyInstance, tunes: TuneStore, deps: MelodiesDeps): void {
  /** The account behind the token, if there is a valid one; a missing or broken session is simply a free learner. */
  async function userOf(req: FastifyRequest): Promise<string | null> {
    const token = parseBearer(req.headers.authorization);
    if (!token) return null;
    try {
      return (await deps.auth.sessionByToken(hashToken(token)))?.userId ?? null;
    } catch {
      return null;
    }
  }

  app.get('/api/melodies', async (req, reply) => {
    let catalog;
    try {
      const view = await deps.access.catalogView(await userOf(req));
      catalog = buildCatalog(await tunes.list(), view);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'catalog failed');
      return reply.status(502).send({ ok: false, error: 'store_failed' });
    }
    const etag = `"${catalog.etag}"`;
    reply.header('etag', etag).header('vary', 'authorization').header('cache-control', 'private, max-age=0, must-revalidate');
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    return { ok: true, etag: catalog.etag, free_max_level: catalog.freeMaxLevel, enforced: catalog.enforced, tunes: catalog.tunes };
  });
}
