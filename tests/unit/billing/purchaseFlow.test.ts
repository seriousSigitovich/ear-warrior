// Spec 025 US3: buying, restoring and finishing a purchase the server could not confirm yet. A fake store and a fake
// entitlement service stand in for the SDK and the network.
import type { BillingClient, PurchaseResult } from '../../../src/services/billing/billing';
import { UNKNOWN_INFO, type EntitlementInfo } from '../../../src/services/billing/entitlement';
import { PENDING_KEY, createPurchaseFlow } from '../../../src/services/billing/purchaseFlow';

const pro: EntitlementInfo = {
  ...UNKNOWN_INFO,
  userId: 'u1',
  pro: true,
  status: 'trial',
  plan: 'yearly',
  enforced: true,
};
const free: EntitlementInfo = { ...UNKNOWN_INFO, userId: 'u1', enforced: true };
const memoryKv = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
  };
};

function setup(
  opts: {
    purchase?: PurchaseResult;
    restore?: 'ok' | 'failed';
    refreshes?: (EntitlementInfo | null)[];
    now?: number;
    kv?: ReturnType<typeof memoryKv>;
  } = {},
) {
  const calls: string[] = [];
  const billing: BillingClient = {
    getOffering: async () => null,
    logIn: async () => undefined,
    purchase: async (id) => {
      calls.push(`purchase:${id}`);
      return opts.purchase ?? { kind: 'purchased' };
    },
    restore: async () => {
      calls.push('restore');
      return opts.restore ?? 'ok';
    },
  };
  const refreshes = [...(opts.refreshes ?? [pro])];
  const entitlement = {
    refresh: async (fromStore?: boolean) => {
      calls.push(`refresh:${fromStore ? 'store' : 'get'}`);
      return refreshes.length ? (refreshes.shift() ?? null) : null;
    },
  };
  const kv = opts.kv ?? memoryKv();
  const flow = createPurchaseFlow({ billing, entitlement, kv, now: () => opts.now ?? 1_000_000 });
  return { flow, calls, kv };
}

describe('purchase', () => {
  it('buys, asks the server to re-read the store, and is done when the server says Pro', async () => {
    const { flow, calls, kv } = setup();
    expect(await flow.purchase('$rc_annual')).toEqual({ kind: 'done', info: pro });
    expect(calls).toEqual(['purchase:$rc_annual', 'refresh:store']);
    expect(kv.data.get(PENDING_KEY) ?? '').toBe('');
  });

  it('a cancelled payment charges nothing and asks nothing', async () => {
    const { flow, calls } = setup({ purchase: { kind: 'cancelled' } });
    expect(await flow.purchase('$rc_annual')).toEqual({ kind: 'cancelled' });
    expect(calls).toEqual(['purchase:$rc_annual']);
  });

  it.each(['offline', 'store_unavailable', 'failed'] as const)(
    'a %s failure is reported as it is',
    async (why) => {
      const { flow, calls } = setup({ purchase: { kind: 'failed', why } });
      expect(await flow.purchase('$rc_monthly')).toEqual({ kind: 'failed', why });
      expect(calls).toEqual(['purchase:$rc_monthly']);
    },
  );

  it('paid but the server could not be reached: pending, remembered, nothing is lost (scenario 3.6)', async () => {
    const { flow, kv } = setup({ refreshes: [null] });
    expect(await flow.purchase('$rc_annual')).toEqual({ kind: 'pending' });
    expect(kv.data.get(PENDING_KEY)).toBe('1000000');
  });

  it('paid but the server does not see Pro yet: also pending', async () => {
    const { flow } = setup({ refreshes: [free] });
    expect((await flow.purchase('$rc_annual')).kind).toBe('pending');
  });
});

describe('retryPending', () => {
  it('does nothing when nothing is pending', async () => {
    const { flow, calls } = setup();
    expect(await flow.retryPending()).toBeNull();
    expect(calls).toEqual([]);
  });

  it('finishes a pending purchase when the server now says Pro, and forgets it', async () => {
    const { flow, calls, kv } = setup({
      kv: memoryKv({ [PENDING_KEY]: '999000' }),
      refreshes: [pro],
    });
    expect(await flow.retryPending()).toEqual(pro);
    expect(calls).toEqual(['refresh:store']);
    expect(kv.data.get(PENDING_KEY) ?? '').toBe('');
  });

  it('keeps it pending while the server still cannot say', async () => {
    const { flow, kv } = setup({ kv: memoryKv({ [PENDING_KEY]: '999000' }), refreshes: [null] });
    expect(await flow.retryPending()).toBeNull();
    expect(kv.data.get(PENDING_KEY)).toBe('999000');
  });

  it('gives up after a day, so a purchase that never happened is not chased for ever', async () => {
    const day = 24 * 60 * 60 * 1000;
    const { flow, calls, kv } = setup({ kv: memoryKv({ [PENDING_KEY]: '0' }), now: day + 1 });
    expect(await flow.retryPending()).toBeNull();
    expect(calls).toEqual([]);
    expect(kv.data.get(PENDING_KEY)).toBe('');
  });
});

describe('restore', () => {
  it('restores and is done when the server says Pro', async () => {
    const { flow, calls } = setup({ refreshes: [pro] });
    expect(await flow.restore()).toEqual({ kind: 'done', info: pro });
    expect(calls).toEqual(['restore', 'refresh:store']);
  });

  it('nothing to restore: said so, not an error', async () => {
    const { flow } = setup({ refreshes: [free] });
    expect(await flow.restore()).toEqual({ kind: 'nothing' });
  });

  it('the store could not restore: failed', async () => {
    const { flow, calls } = setup({ restore: 'failed' });
    expect(await flow.restore()).toEqual({ kind: 'failed', why: 'failed' });
    expect(calls).toEqual(['restore']);
  });

  it('restored but the server cannot be reached: offline, to try again', async () => {
    const { flow } = setup({ refreshes: [null] });
    expect(await flow.restore()).toEqual({ kind: 'failed', why: 'offline' });
  });
});
