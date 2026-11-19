// What the app knows about the learner's Pro (spec 025): the server's answer to GET /api/entitlement, and a copy of it on
// the device so a screen can draw before the network answers. The copy is a hint, never authority: the server refuses
// locked content whatever the device says. Pure apart from the injected key-value store.
import type { KeyValueStore } from '../../lib/deviceId';

export type ProStatus = 'none' | 'trial' | 'active' | 'grace' | 'expired';
export type ProPlan = 'yearly' | 'monthly' | 'owner';

export interface EntitlementInfo {
  userId: string | null;
  pro: boolean;
  status: ProStatus;
  plan: ProPlan | null;
  /** ISO time the paid or trial period ends; null when it has no end (an owner grant) or there is none. */
  expiresAt: string | null;
  willRenew: boolean;
  /** Levels up to this are free. */
  freeMaxLevel: number;
  /** While false (a server or build that does not enforce the paywall yet) everyone is treated as Pro. */
  enforced: boolean;
}

/** Before the server has said anything: free, nothing enforced — the safe state for a build that cannot ask. */
export const UNKNOWN_INFO: EntitlementInfo = {
  userId: null,
  pro: false,
  status: 'none',
  plan: null,
  expiresAt: null,
  willRenew: false,
  freeMaxLevel: 2,
  enforced: false,
};

export const ENTITLEMENT_KEY = 'ew.entitlement';
/** A copy older than this is shown but asked about again at once. */
export const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const STATUSES: readonly ProStatus[] = ['none', 'trial', 'active', 'grace', 'expired'];
const PLANS: readonly ProPlan[] = ['yearly', 'monthly', 'owner'];

/** The body of GET /api/entitlement (and its refresh) as info; null when it is not one. */
export function parseEntitlement(raw: unknown): EntitlementInfo | null {
  if (!isObject(raw) || raw.ok !== true) return null;
  const { user_id, pro, status, plan, expires_at, will_renew, free_max_level, enforced } = raw;
  if (typeof pro !== 'boolean' || typeof enforced !== 'boolean') return null;
  if (typeof status !== 'string' || !STATUSES.includes(status as ProStatus)) return null;
  if (
    typeof free_max_level !== 'number' ||
    !Number.isInteger(free_max_level) ||
    free_max_level < 1 ||
    free_max_level > 9
  )
    return null;
  return {
    userId: typeof user_id === 'string' ? user_id : null,
    pro,
    status: status as ProStatus,
    plan: typeof plan === 'string' && PLANS.includes(plan as ProPlan) ? (plan as ProPlan) : null,
    expiresAt:
      typeof expires_at === 'string' && !Number.isNaN(Date.parse(expires_at)) ? expires_at : null,
    willRenew: will_renew === true,
    freeMaxLevel: free_max_level,
    enforced,
  };
}

/** True when the learner is Pro right now — a cached Pro whose period has run out no longer counts. */
export function isProNow(info: EntitlementInfo, now: number): boolean {
  return info.pro && (info.expiresAt === null || Date.parse(info.expiresAt) > now);
}

/** True when content above the free level is open to this learner: Pro, or nothing is enforced. */
export function opensAllLevels(info: EntitlementInfo, now: number): boolean {
  return !info.enforced || isProNow(info, now);
}

interface Stored {
  info: EntitlementInfo;
  checkedAt: number;
}

export async function writeCached(
  kv: KeyValueStore,
  info: EntitlementInfo,
  now: number,
): Promise<void> {
  await kv
    .setItem(ENTITLEMENT_KEY, JSON.stringify({ info, checkedAt: now } satisfies Stored))
    .catch(() => undefined);
}

/** The saved copy and whether it is old; null when there is none or it cannot be read. */
export async function readCached(
  kv: KeyValueStore,
  now: number,
): Promise<{ info: EntitlementInfo; stale: boolean } | null> {
  try {
    const raw: unknown = JSON.parse((await kv.getItem(ENTITLEMENT_KEY)) ?? 'null');
    if (!isObject(raw) || typeof raw.checkedAt !== 'number' || !isObject(raw.info)) return null;
    const i = raw.info;
    const info = parseEntitlement({
      ok: true,
      user_id: i.userId,
      pro: i.pro,
      status: i.status,
      plan: i.plan,
      expires_at: i.expiresAt,
      will_renew: i.willRenew,
      free_max_level: i.freeMaxLevel,
      enforced: i.enforced,
    });
    return info ? { info, stale: now - raw.checkedAt > CACHE_MAX_AGE_MS } : null;
  } catch {
    return null;
  }
}
