// Postgres BillingStore (Drizzle). Tables: db/ddl.ts.
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { appSettings, entitlements, storeEvents } from '../db/schema.js';
import { mergeEntitlements, type Entitlement, type Plan, type Source, type Status, type StoreEvent, type StoreEventType } from './entitlement.js';
import type { BillingStore } from './store.js';

type Db = PostgresJsDatabase<Record<string, unknown>>;

const toEnt = (r: typeof entitlements.$inferSelect): Entitlement => ({
  userId: r.userId,
  source: r.source as Source,
  plan: r.plan as Plan,
  status: r.status as Status,
  since: r.since,
  expiresAt: r.expiresAt,
  willRenew: r.willRenew,
  reason: r.reason,
  updatedAt: r.updatedAt,
});

const toEvent = (r: typeof storeEvents.$inferSelect): StoreEvent => ({
  eventId: r.eventId,
  userId: r.userId,
  type: r.type as StoreEventType,
  plan: r.plan as StoreEvent['plan'],
  priceMicros: r.priceMicros,
  currency: r.currency,
  priceUsdMicros: r.priceUsdMicros,
  isTrial: r.isTrial,
  occurredAt: r.occurredAt,
  expiresAt: r.expiresAt,
  sandbox: r.sandbox,
});

export function createPgBillingStore(db: Db): BillingStore {
  return {
    async entitlementsOf(userId) {
      return (await db.select().from(entitlements).where(eq(entitlements.userId, userId))).map(toEnt);
    },

    async entitlement(userId, source) {
      const [row] = await db.select().from(entitlements).where(and(eq(entitlements.userId, userId), eq(entitlements.source, source))).limit(1);
      return row ? toEnt(row) : null;
    },

    async putEntitlement(e) {
      await db
        .insert(entitlements)
        .values(e)
        .onConflictDoUpdate({
          target: [entitlements.userId, entitlements.source],
          set: { plan: e.plan, status: e.status, since: e.since, expiresAt: e.expiresAt, willRenew: e.willRenew, reason: e.reason, updatedAt: e.updatedAt },
        });
    },

    async insertStoreEvent(e, now) {
      const rows = await db
        .insert(storeEvents)
        .values({ ...e, receivedAt: now })
        .onConflictDoNothing()
        .returning({ id: storeEvents.eventId });
      return rows.length > 0;
    },

    async storeEventsBetween(from, to) {
      const rows = await db
        .select()
        .from(storeEvents)
        .where(and(gte(storeEvents.occurredAt, from), lt(storeEvents.occurredAt, to)))
        .orderBy(asc(storeEvents.occurredAt));
      return rows.map(toEvent);
    },

    async moveUser(from, to) {
      if (from === to) return;
      await db.transaction(async (tx) => {
        const mine = await tx.select().from(entitlements).where(eq(entitlements.userId, from));
        for (const r of mine) {
          const [existing] = await tx.select().from(entitlements).where(and(eq(entitlements.userId, to), eq(entitlements.source, r.source))).limit(1);
          const moved = { ...toEnt(r), userId: to };
          const row = existing ? mergeEntitlements(toEnt(existing), moved) : moved;
          await tx.delete(entitlements).where(and(eq(entitlements.userId, from), eq(entitlements.source, r.source)));
          await tx
            .insert(entitlements)
            .values(row)
            .onConflictDoUpdate({
              target: [entitlements.userId, entitlements.source],
              set: { plan: row.plan, status: row.status, since: row.since, expiresAt: row.expiresAt, willRenew: row.willRenew, reason: row.reason, updatedAt: row.updatedAt },
            });
        }
        await tx.update(storeEvents).set({ userId: to }).where(eq(storeEvents.userId, from));
      });
    },

    async getSetting(key) {
      const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
      return row ? row.value : undefined;
    },

    async setSetting(key, value, now) {
      await db
        .insert(appSettings)
        .values({ key, value, updatedAt: now })
        .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
    },
  };
}
