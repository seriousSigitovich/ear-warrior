// The owner's switches (spec 025): the highest free level and whether the paywall is enforced. Kept in `app_settings`
// and read through a 60-second cache, so a request never waits for the database twice a minute.
import { LOCAL_ANSWER_MAX_LEVEL, MAX_LEVEL } from '../game/config.js';
import type { BillingStore } from './store.js';

export interface AppSettings {
  /** Levels up to this are free. */
  freeMaxLevel: number;
  /** While false, every learner is treated as Pro (old app builds have no paywall — plan D3). */
  enforced: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = { freeMaxLevel: 2, enforced: false };

const TTL_MS = 60_000;
const KEY_LEVEL = 'free_max_level';
const KEY_ENFORCED = 'paywall_enforced';
const KEY_TEST_USERS = 'paywall_test_users';

/** Levels with on-device answers cannot be paid ones: they would be locked yet readable (research R13). */
const validLevel = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= LOCAL_ANSWER_MAX_LEVEL && v <= MAX_LEVEL;

export interface Settings {
  get(): Promise<AppSettings>;
  set(patch: Partial<AppSettings>): Promise<AppSettings>;
  /** Accounts the limits apply to even while `enforced` is false: the owner's way to try the paywall on a real phone. */
  testUsers(): Promise<string[]>;
  setTestUsers(ids: string[]): Promise<string[]>;
}

export function createSettings(store: Pick<BillingStore, 'getSetting' | 'setSetting'>, now: () => Date): Settings {
  let cached: { value: AppSettings; at: number } | null = null;
  let cachedTesters: { value: string[]; at: number } | null = null;

  async function load(): Promise<AppSettings> {
    const [level, enforced] = await Promise.all([store.getSetting(KEY_LEVEL), store.getSetting(KEY_ENFORCED)]);
    return {
      freeMaxLevel: validLevel(level) ? level : DEFAULT_SETTINGS.freeMaxLevel,
      enforced: typeof enforced === 'boolean' ? enforced : DEFAULT_SETTINGS.enforced,
    };
  }

  return {
    async get() {
      const t = now().getTime();
      if (cached && t - cached.at < TTL_MS) return cached.value;
      const value = await load();
      cached = { value, at: t };
      return value;
    },

    async set(patch) {
      if (patch.freeMaxLevel !== undefined && !validLevel(patch.freeMaxLevel)) {
        throw new RangeError(`free_max_level must be a whole number from ${LOCAL_ANSWER_MAX_LEVEL} to ${MAX_LEVEL}`);
      }
      const t = now();
      if (patch.freeMaxLevel !== undefined) await store.setSetting(KEY_LEVEL, patch.freeMaxLevel, t);
      if (patch.enforced !== undefined) await store.setSetting(KEY_ENFORCED, patch.enforced, t);
      cached = null;
      return this.get();
    },

    async testUsers() {
      const t = now().getTime();
      if (cachedTesters && t - cachedTesters.at < TTL_MS) return cachedTesters.value;
      const raw = await store.getSetting(KEY_TEST_USERS);
      const value = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
      cachedTesters = { value, at: t };
      return value;
    },

    async setTestUsers(ids) {
      await store.setSetting(KEY_TEST_USERS, ids, now());
      cachedTesters = null;
      return this.testUsers();
    },
  };
}
