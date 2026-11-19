import {
  CACHE_MAX_AGE_MS,
  ENTITLEMENT_KEY,
  UNKNOWN_INFO,
  isProNow,
  opensAllLevels,
  parseEntitlement,
  readCached,
  writeCached,
  type EntitlementInfo,
} from '../../../src/services/billing/entitlement';

const body = (over: Record<string, unknown> = {}) => ({
  ok: true,
  user_id: '00000000-0000-0000-0000-000000000001',
  pro: true,
  status: 'trial',
  plan: 'yearly',
  expires_at: '2026-11-27T10:00:00.000Z',
  will_renew: true,
  free_max_level: 2,
  enforced: true,
  ...over,
});

const memoryKv = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
  };
};

describe('parseEntitlement', () => {
  it('reads the server answer', () => {
    expect(parseEntitlement(body())).toEqual({
      userId: '00000000-0000-0000-0000-000000000001',
      pro: true,
      status: 'trial',
      plan: 'yearly',
      expiresAt: '2026-11-27T10:00:00.000Z',
      willRenew: true,
      freeMaxLevel: 2,
      enforced: true,
    });
  });
  it('a free account has no plan and no end', () => {
    const i = parseEntitlement(
      body({ pro: false, status: 'none', plan: null, expires_at: null, will_renew: false }),
    )!;
    expect(i.pro).toBe(false);
    expect(i.plan).toBeNull();
    expect(i.expiresAt).toBeNull();
  });
  it('rejects what is not an entitlement answer', () => {
    for (const bad of [
      null,
      'x',
      {},
      { ok: false },
      body({ pro: 'yes' }),
      body({ status: 'weird' }),
      body({ free_max_level: 0 }),
      body({ free_max_level: 'two' }),
      body({ enforced: undefined }),
    ]) {
      expect(parseEntitlement(bad)).toBeNull();
    }
  });
  it('an unknown plan or a bad date is dropped, not fatal', () => {
    const i = parseEntitlement(body({ plan: 'lifetime', expires_at: 'soon' }))!;
    expect(i.plan).toBeNull();
    expect(i.expiresAt).toBeNull();
  });
});

describe('isProNow / opensAllLevels', () => {
  const info = (over: Partial<EntitlementInfo> = {}): EntitlementInfo => ({
    ...UNKNOWN_INFO,
    enforced: true,
    ...over,
  });
  const T = Date.parse('2026-11-20T10:00:00Z');
  it('Pro with a future end counts; with a past end it does not, even from a cached copy', () => {
    expect(isProNow(info({ pro: true, expiresAt: '2026-11-27T00:00:00Z' }), T)).toBe(true);
    expect(isProNow(info({ pro: true, expiresAt: '2026-11-19T00:00:00Z' }), T)).toBe(false);
  });
  it('Pro with no end (an owner grant) counts', () =>
    expect(isProNow(info({ pro: true }), T)).toBe(true));
  it('not Pro is not Pro', () => expect(isProNow(info(), T)).toBe(false));
  it('everything is open while nothing is enforced, whoever asks', () => {
    expect(opensAllLevels(info({ enforced: false }), T)).toBe(true);
    expect(opensAllLevels(info(), T)).toBe(false);
    expect(opensAllLevels(info({ pro: true }), T)).toBe(true);
  });
  it('the state before the server has said anything opens everything (fail open)', () => {
    expect(opensAllLevels(UNKNOWN_INFO, T)).toBe(true);
  });
});

describe('device copy', () => {
  const T = 1_000_000;
  const info = parseEntitlement(body())!;
  it('writes and reads back, fresh', async () => {
    const kv = memoryKv();
    await writeCached(kv, info, T);
    expect(await readCached(kv, T + 1000)).toEqual({ info, stale: false });
  });
  it('is stale after a day but still returned', async () => {
    const kv = memoryKv();
    await writeCached(kv, info, T);
    expect((await readCached(kv, T + CACHE_MAX_AGE_MS + 1))?.stale).toBe(true);
  });
  it('nothing, junk or a broken copy reads as no copy', async () => {
    expect(await readCached(memoryKv(), T)).toBeNull();
    expect(await readCached(memoryKv({ [ENTITLEMENT_KEY]: 'not json' }), T)).toBeNull();
    expect(
      await readCached(
        memoryKv({ [ENTITLEMENT_KEY]: JSON.stringify({ checkedAt: 1, info: { pro: 'x' } }) }),
        T,
      ),
    ).toBeNull();
  });
  it('a failing store does not throw', async () => {
    const broken = {
      getItem: async () => {
        throw new Error('x');
      },
      setItem: async () => {
        throw new Error('x');
      },
    };
    await expect(writeCached(broken, info, T)).resolves.toBeUndefined();
    await expect(readCached(broken, T)).resolves.toBeNull();
  });
});
