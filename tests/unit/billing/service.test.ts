import {
  createEntitlementClient,
  type EntitlementAnswer,
  type EntitlementClient,
} from '../../../src/services/billing/client';
import { UNKNOWN_INFO, parseEntitlement } from '../../../src/services/billing/entitlement';
import { createEntitlementService } from '../../../src/services/billing/service';

const okBody = (over: Record<string, unknown> = {}) => ({
  ok: true,
  user_id: 'u1',
  pro: true,
  status: 'active',
  plan: 'yearly',
  expires_at: '2027-11-20T10:00:00.000Z',
  will_renew: true,
  free_max_level: 2,
  enforced: true,
  ...over,
});
const info = (over: Record<string, unknown> = {}) => parseEntitlement(okBody(over))!;
const memoryKv = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
  };
};

function setup(answers: EntitlementAnswer[]) {
  const calls: string[] = [];
  const client: EntitlementClient = {
    get: async (t) => {
      calls.push(`get:${t}`);
      return answers.shift() ?? { kind: 'offline' };
    },
    refresh: async (t) => {
      calls.push(`refresh:${t}`);
      return answers.shift() ?? { kind: 'offline' };
    },
  };
  const tokens = ['tok1', 'tok2'];
  const rejected: string[] = [];
  const identity = {
    token: async () => tokens[0] ?? null,
    rejected: async (t: string) => {
      rejected.push(t);
      tokens.shift();
    },
  };
  const kv = memoryKv();
  const service = createEntitlementService({ client, identity, kv, now: () => 5000 });
  return { service, calls, rejected, kv };
}

describe('entitlement service', () => {
  it('starts unknown, then holds what the server said and keeps a device copy', async () => {
    const { service, kv } = setup([{ kind: 'ok', info: info() }]);
    expect(service.current()).toBe(UNKNOWN_INFO);
    const seen: boolean[] = [];
    service.subscribe(() => seen.push(service.current().pro));
    expect((await service.refresh())?.pro).toBe(true);
    expect(service.current().plan).toBe('yearly');
    expect(seen).toEqual([true]);
    expect(kv.data.size).toBe(1);
  });

  it('init loads the device copy', async () => {
    const a = setup([{ kind: 'ok', info: info() }]);
    await a.service.refresh();
    const b = createEntitlementService({
      client: null,
      identity: { token: async () => null, rejected: async () => undefined },
      kv: a.kv,
      now: () => 6000,
    });
    await b.init();
    expect(b.current().pro).toBe(true);
  });

  it('refresh(true) asks the server to re-read the store', async () => {
    const { service, calls } = setup([{ kind: 'ok', info: info() }]);
    await service.refresh(true);
    expect(calls).toEqual(['refresh:tok1']);
  });

  it('offline keeps the last state and says so with null', async () => {
    const { service } = setup([{ kind: 'ok', info: info() }, { kind: 'offline' }]);
    await service.refresh();
    expect(await service.refresh()).toBeNull();
    expect(service.current().pro).toBe(true);
  });

  it('an unauthorized token is dropped and the call is tried once more with the next identity', async () => {
    const { service, calls, rejected } = setup([
      { kind: 'unauthorized' },
      { kind: 'ok', info: info({ pro: false, status: 'none' }) },
    ]);
    const out = await service.refresh();
    expect(out?.pro).toBe(false);
    expect(rejected).toEqual(['tok1']);
    expect(calls).toEqual(['get:tok1', 'get:tok2']);
  });

  it('without a backend it never answers', async () => {
    const service = createEntitlementService({
      client: null,
      identity: { token: async () => 't', rejected: async () => undefined },
      kv: memoryKv(),
    });
    expect(await service.refresh()).toBeNull();
  });
});

describe('entitlement client', () => {
  const respond = (status: number, body: unknown) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('has no client without a backend', () =>
    expect(createEntitlementClient(undefined)).toBeNull());
  it('reads the answer, sending the token', async () => {
    let seen: { url: string; method: string; auth: string } | null = null;
    const f = (async (url: string, init: { method: string; headers: Record<string, string> }) => {
      seen = { url, method: init.method, auth: init.headers.Authorization };
      return new Response(JSON.stringify(okBody()), { status: 200 });
    }) as unknown as typeof fetch;
    const out = await createEntitlementClient('https://api.example/', f)!.refresh('tk');
    expect(out.kind).toBe('ok');
    expect(seen).toEqual({
      url: 'https://api.example/api/entitlement/refresh',
      method: 'POST',
      auth: 'Bearer tk',
    });
  });
  it('401 is unauthorized; other statuses, junk and network errors are offline', async () => {
    expect((await createEntitlementClient('https://a', respond(401, {}))!.get('t')).kind).toBe(
      'unauthorized',
    );
    expect((await createEntitlementClient('https://a', respond(502, {}))!.get('t')).kind).toBe(
      'offline',
    );
    expect(
      (await createEntitlementClient('https://a', respond(200, { nope: 1 }))!.get('t')).kind,
    ).toBe('offline');
    const boom = (async () => {
      throw new Error('net');
    }) as unknown as typeof fetch;
    expect((await createEntitlementClient('https://a', boom)!.get('t')).kind).toBe('offline');
  });
});
