// The payment SDK (RevenueCat's react-native-purchases) behind a small interface, so the rest of the app and its tests never
// touch native code. The SDK is required lazily, like expo-secure-store in services/auth/session.ts: the Jest runner never
// loads it, and a build without the module (or without the key) simply has no store — the paywall then says so.
import type { StoreOffering } from './offering';

export type PurchaseResult =
  | { kind: 'purchased' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; why: 'offline' | 'store_unavailable' | 'failed' };

export interface BillingClient {
  /** The offering to show, or null when the store cannot give one. */
  getOffering(): Promise<StoreOffering | null>;
  /** Tell the SDK which account is buying: the server account id, so the purchase belongs to it. */
  logIn(userId: string): Promise<void>;
  /** Ask the store to sell the package (the SDK opens Google Play's sheet). */
  purchase(packageId: string): Promise<PurchaseResult>;
  /** Ask the store for this Google account's purchases. */
  restore(): Promise<'ok' | 'failed'>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped native module handle, as in services/auth/session.ts
type Sdk = any;

/** The SDK-backed client, or null when the build has no key or no module. */
export function createBillingClient(apiKey: string | undefined): BillingClient | null {
  if (!apiKey) return null;
  let sdk: Sdk | null | undefined;
  let configured = false;

  function purchases(): Sdk | null {
    if (sdk !== undefined) return sdk;
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      sdk = require('react-native-purchases').default;
    } catch {
      sdk = null;
    }
    if (sdk && !configured) {
      try {
        sdk.configure({ apiKey });
        configured = true;
      } catch {
        sdk = null;
      }
    }
    return sdk;
  }

  /** The SDK's error as one of our reasons (its codes are strings: "10" network, "35" offline, "2" store problem, …). */
  const reasonOf = (e: { code?: string }): 'offline' | 'store_unavailable' | 'failed' =>
    e.code === '10' || e.code === '35'
      ? 'offline'
      : ['2', '3', '5', '23'].includes(e.code ?? '')
        ? 'store_unavailable'
        : 'failed';

  return {
    async getOffering() {
      const p = purchases();
      if (!p) return null;
      try {
        const offerings = await p.getOfferings();
        return (offerings.current ?? offerings.all?.default ?? null) as StoreOffering | null;
      } catch {
        return null;
      }
    },

    async logIn(userId) {
      const p = purchases();
      if (!p) throw new Error('no payment SDK');
      await p.logIn(userId); // a failure is the caller's to retry (loginTracker)
    },

    async purchase(packageId) {
      const p = purchases();
      if (!p) return { kind: 'failed', why: 'store_unavailable' };
      try {
        const offerings = await p.getOfferings();
        const offering = offerings.current ?? offerings.all?.default;
        const pack = offering?.availablePackages?.find(
          (x: { identifier: string }) => x.identifier === packageId,
        );
        if (!pack) return { kind: 'failed', why: 'store_unavailable' };
        await p.purchasePackage(pack);
        return { kind: 'purchased' };
      } catch (e) {
        const err = e as { userCancelled?: boolean | null; code?: string };
        if (err.userCancelled === true || err.code === '1') return { kind: 'cancelled' };
        return { kind: 'failed', why: reasonOf(err) };
      }
    },

    async restore() {
      const p = purchases();
      if (!p) return 'failed';
      try {
        await p.restorePurchases();
        return 'ok';
      } catch {
        return 'failed';
      }
    },
  };
}
