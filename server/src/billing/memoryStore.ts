// In-memory BillingStore for route tests; the same contract as Postgres (store.contract.ts).
import { mergeEntitlements, type Entitlement, type StoreEvent } from './entitlement.js';
import type { BillingStore } from './store.js';

export function createMemoryBillingStore(): BillingStore {
  const rows = new Map<string, Entitlement>(); // `${userId}:${source}`
  const events = new Map<string, StoreEvent>();
  const settings = new Map<string, unknown>();
  const key = (userId: string, source: string) => `${userId}:${source}`;

  return {
    async entitlementsOf(userId) {
      return [...rows.values()].filter((r) => r.userId === userId).map((r) => ({ ...r }));
    },
    async entitlement(userId, source) {
      const r = rows.get(key(userId, source));
      return r ? { ...r } : null;
    },
    async putEntitlement(e) {
      rows.set(key(e.userId, e.source), { ...e });
    },
    async insertStoreEvent(e) {
      if (events.has(e.eventId)) return false;
      events.set(e.eventId, { ...e });
      return true;
    },
    async storeEventsBetween(from, to) {
      return [...events.values()]
        .filter((e) => e.occurredAt.getTime() >= from.getTime() && e.occurredAt.getTime() < to.getTime())
        .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
        .map((e) => ({ ...e }));
    },
    async moveUser(from, to) {
      if (from === to) return;
      for (const r of [...rows.values()].filter((x) => x.userId === from)) {
        rows.delete(key(from, r.source));
        const existing = rows.get(key(to, r.source));
        rows.set(key(to, r.source), existing ? mergeEntitlements(existing, { ...r, userId: to }) : { ...r, userId: to });
      }
      for (const e of events.values()) if (e.userId === from) e.userId = to;
    },
    async getSetting(k) {
      return settings.get(k);
    },
    async setSetting(k, v) {
      settings.set(k, v);
    },
  };
}
