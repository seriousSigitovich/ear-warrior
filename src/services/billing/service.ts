// The learner's Pro as the running app holds it (spec 025): the last known state (from the device copy at launch, then
// from the server), refreshed on demand. Screens subscribe and redraw; nothing here unlocks anything by itself — the
// server decides, this only tells the screens what to draw. Never throws.
import type { KeyValueStore } from '../../lib/deviceId';
import type { EntitlementClient } from './client';
import { UNKNOWN_INFO, readCached, writeCached, type EntitlementInfo } from './entitlement';

export interface EntitlementService {
  /** The last known state; `UNKNOWN_INFO` until the device copy or the server has given one. */
  current(): EntitlementInfo;
  subscribe(listener: () => void): () => void;
  /** Load the device copy (call once at launch). */
  init(): Promise<void>;
  /** Ask the server. `fromStore` makes it re-read the store first (after a purchase or a restore). Returns the state or null when it could not be had. */
  refresh(fromStore?: boolean): Promise<EntitlementInfo | null>;
}

interface Deps {
  client: EntitlementClient | null;
  /** Same shape as the rewards identity: the token to use, and a way to say it was refused. */
  identity: { token(): Promise<string | null>; rejected(token: string): Promise<void> };
  kv: KeyValueStore;
  now?: () => number;
}

export function createEntitlementService({
  client,
  identity,
  kv,
  now = Date.now,
}: Deps): EntitlementService {
  let info: EntitlementInfo = UNKNOWN_INFO;
  const listeners = new Set<() => void>();
  const set = (next: EntitlementInfo) => {
    info = next;
    for (const l of [...listeners]) l();
  };

  return {
    current: () => info,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async init() {
      const cached = await readCached(kv, now());
      if (cached && info === UNKNOWN_INFO) set(cached.info);
    },

    async refresh(fromStore = false) {
      if (!client) return null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const token = await identity.token().catch(() => null);
        if (!token) return null;
        const answer = await (fromStore ? client.refresh(token) : client.get(token));
        if (answer.kind === 'ok') {
          await writeCached(kv, answer.info, now());
          set(answer.info);
          return answer.info;
        }
        if (answer.kind === 'offline') return null;
        await identity.rejected(token); // unauthorized: forget the token and try once with a fresh identity
      }
      return null;
    },
  };
}
