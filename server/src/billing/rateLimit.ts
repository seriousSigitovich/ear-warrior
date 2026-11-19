// A small sliding-window limiter, per process. The API runs as stateless serverless instances, so this is a best-effort
// brake on one account hammering an endpoint that costs an outside call, not a security limit (the auth limits, which
// are, live in Postgres: auth/limits.ts).
export interface WindowLimiter {
  /** True and counts the hit when `key` is under the limit; false otherwise. */
  take(key: string): boolean;
  size(): number;
}

export function createWindowLimiter(max: number, windowMs: number, now: () => Date): WindowLimiter {
  const hits = new Map<string, number[]>();
  const prune = (t: number) => {
    for (const [k, v] of hits) {
      const kept = v.filter((x) => t - x < windowMs);
      if (kept.length === 0) hits.delete(k);
      else hits.set(k, kept);
    }
  };
  return {
    take(key) {
      const t = now().getTime();
      prune(t);
      const mine = hits.get(key) ?? [];
      if (mine.length >= max) return false;
      hits.set(key, [...mine, t]);
      return true;
    },
    size: () => hits.size,
  };
}
