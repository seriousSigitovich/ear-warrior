// Persistence seam of spec 025: entitlements, the store's events and the owner's switches. Two implementations
// satisfy one contract (store.contract.ts): Postgres in production (pgStore.ts), memory in route tests (memoryStore.ts).
import type { Entitlement, Source, StoreEvent } from './entitlement.js';

export interface BillingStore {
  /** Every row of the account (at most one per source). */
  entitlementsOf(userId: string): Promise<Entitlement[]>;
  /** Insert or replace the account's row of that source. */
  putEntitlement(e: Entitlement): Promise<void>;
  /** The account's row of one source, or null. */
  entitlement(userId: string, source: Source): Promise<Entitlement | null>;
  /** Stores a store event once; false when that `eventId` is already there (a repeat of the webhook). */
  insertStoreEvent(e: StoreEvent, now: Date): Promise<boolean>;
  /** Events with `from <= occurredAt < to`, oldest first. */
  storeEventsBetween(from: Date, to: Date): Promise<StoreEvent[]>;
  /** Spec 025 FR-012: a guest account is folded into the real one — rows move, the longer one wins on a clash. */
  moveUser(from: string, to: string): Promise<void>;
  getSetting(key: string): Promise<unknown | undefined>;
  setSetting(key: string, value: unknown, now: Date): Promise<void>;
}
