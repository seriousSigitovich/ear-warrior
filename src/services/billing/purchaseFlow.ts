// Buying, restoring and finishing a purchase (spec 025 US3). The store takes the payment; this decides what the learner is
// told and makes sure a purchase the server could not confirm yet is not lost: it is remembered and asked about again at
// the next launch or foreground, for a day. Pure over its parts (the billing client, the entitlement service, the key-value
// store), so each outcome is table-testable. Never throws.
import type { KeyValueStore } from '../../lib/deviceId';
import type { BillingClient } from './billing';
import type { EntitlementInfo } from './entitlement';

export const PENDING_KEY = 'ew.purchase.pending';
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type FlowOutcome =
  /** Pro is on: the server confirmed it. */
  | { kind: 'done'; info: EntitlementInfo }
  /** Paid, but the server has not confirmed it yet: it will be, by itself. */
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  /** Restore: the store has no purchase for this account. */
  | { kind: 'nothing' }
  | { kind: 'failed'; why: 'offline' | 'store_unavailable' | 'failed' };

interface Deps {
  billing: BillingClient;
  entitlement: { refresh(fromStore?: boolean): Promise<EntitlementInfo | null> };
  kv: KeyValueStore;
  now?: () => number;
}

export function createPurchaseFlow({ billing, entitlement, kv, now = Date.now }: Deps) {
  const mark = (value: string) => kv.setItem(PENDING_KEY, value).catch(() => undefined);

  return {
    async purchase(packageId: string): Promise<FlowOutcome> {
      const paid = await billing.purchase(packageId);
      if (paid.kind === 'cancelled') return { kind: 'cancelled' };
      if (paid.kind === 'failed') return { kind: 'failed', why: paid.why };
      // The store has the money. Ask the server to see it now; if it cannot, remember to ask again.
      const info = await entitlement.refresh(true);
      if (info?.pro) {
        await mark('');
        return { kind: 'done', info };
      }
      await mark(String(now()));
      return { kind: 'pending' };
    },

    async restore(): Promise<FlowOutcome> {
      if ((await billing.restore()) === 'failed') return { kind: 'failed', why: 'failed' };
      const info = await entitlement.refresh(true);
      if (!info) return { kind: 'failed', why: 'offline' };
      return info.pro ? { kind: 'done', info } : { kind: 'nothing' };
    },

    /** At launch and on foreground: finish a purchase that was paid but not confirmed. The state when it was, else null. */
    async retryPending(): Promise<EntitlementInfo | null> {
      const raw = await kv.getItem(PENDING_KEY).catch(() => null);
      if (!raw) return null;
      const since = Number(raw);
      if (!Number.isFinite(since) || now() - since > PENDING_MAX_AGE_MS) {
        await mark('');
        return null;
      }
      const info = await entitlement.refresh(true);
      if (info?.pro) {
        await mark('');
        return info;
      }
      return null;
    },
  };
}
