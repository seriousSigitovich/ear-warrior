// The running app's Pro state (spec 025): one entitlement service over the device's key-value store, the server and the
// learner's identity. Started once at launch; refreshed when the app returns to the foreground and when the learner
// signs in or out. When what the learner may open changes, the library is asked for again (tunes lock or unlock).
import { keyValueOverRowStore } from '../../lib/deviceId';
import { getAuthService } from '../../features/auth/authService';
import { getIdentity } from '../rewards/instance';
import { KEY_VALUE_TABLE, defaultRowStore } from '../storage/db';
import { createBillingClient, type BillingClient } from './billing';
import { createEntitlementClient } from './client';
import { opensAllLevels } from './entitlement';
import { createLoginTracker } from './loginTracker';
import { createPurchaseFlow } from './purchaseFlow';
import { createEntitlementService, type EntitlementService } from './service';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

let service: EntitlementService | undefined;
let billing: BillingClient | null | undefined;
let flow: ReturnType<typeof createPurchaseFlow> | null | undefined;

/** The payment SDK, or null in a build without the key or the module (the paywall then says it is unavailable). */
export function getBilling(): BillingClient | null {
  if (billing === undefined)
    billing = createBillingClient(process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY);
  return billing;
}

/** Buying and restoring, or null when there is no payment SDK. */
export function getPurchaseFlow(): ReturnType<typeof createPurchaseFlow> | null {
  if (flow === undefined) {
    const b = getBilling();
    flow = b
      ? createPurchaseFlow({
          billing: b,
          entitlement: getEntitlement(),
          kv: keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE),
        })
      : null;
  }
  return flow;
}

export function getEntitlement(): EntitlementService {
  return (service ??= createEntitlementService({
    client: createEntitlementClient(API_URL),
    identity: getIdentity(),
    kv: keyValueOverRowStore(defaultRowStore(), KEY_VALUE_TABLE),
  }));
}

let started = false;

/** At launch: the device copy first (so a screen can draw), then the server. `onChange` runs when what is open to the learner changes. */
export function startEntitlement(onChange: () => void): void {
  if (started) return;
  started = true;
  const svc = getEntitlement();
  let open = opensAllLevels(svc.current(), Date.now());
  const b = getBilling();
  const login = b ? createLoginTracker(b) : null;
  svc.subscribe(() => {
    // The account that buys is the account the server knows this install as (spec 025, research R4).
    void login?.sync(svc.current().userId);
    const now = opensAllLevels(svc.current(), Date.now());
    if (now !== open) {
      open = now;
      onChange();
    }
  });
  void (async () => {
    await svc.init();
    await svc.refresh();
    await getPurchaseFlow()?.retryPending(); // a purchase paid for but not confirmed yet
  })().catch(() => undefined);
  // The account behind the token changes at sign-in and sign-out: so may the learner's Pro.
  getAuthService().onAuthChange(() => {
    void svc.refresh().catch(() => undefined);
  });
}
