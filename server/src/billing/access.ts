// The one place that decides who may play which level (spec 025 FR-003). Every route asks it; nothing else knows the
// rule. It fails open: when the settings or the entitlement cannot be read, nobody is refused, because a database
// hiccup must never lock out a learner who has paid (plan D3 and the kill switch rely on the same idea).
import { isPro } from './entitlement.js';
import type { Settings } from './settings.js';
import { DEFAULT_SETTINGS, type AppSettings } from './settings.js';
import type { BillingStore } from './store.js';

export interface Refusal {
  level: number;
  freeMaxLevel: number;
}

/** What the catalog needs to know about the asker. */
export interface CatalogView {
  enforced: boolean;
  freeMaxLevel: number;
  pro: boolean;
}

export interface Access {
  /** The current switches; the unenforced defaults when they cannot be read. */
  settings(): Promise<AppSettings>;
  /** The switches as this account sees them: `enforced` is also true for a test user while the global switch is off. */
  settingsFor(userId: string): Promise<AppSettings>;
  /** Null when the account may use a tune of `level`; otherwise what to tell it. */
  gate(userId: string, level: number): Promise<Refusal | null>;
  /** The view the catalog is built for; a missing account is a free learner. */
  catalogView(userId: string | null): Promise<CatalogView>;
}

export interface AccessDeps {
  store: Pick<BillingStore, 'entitlementsOf'>;
  settings: Settings;
  now: () => Date;
  /** Reports an outage that made the gate fail open. */
  onError?: (err: unknown, what: string) => void;
}

export function createAccess(deps: AccessDeps): Access {
  const { store, settings, now, onError } = deps;

  async function readSettings(): Promise<AppSettings> {
    try {
      return await settings.get();
    } catch (err) {
      onError?.(err, 'billing settings unreadable, failing open');
      return { ...DEFAULT_SETTINGS, enforced: false };
    }
  }

  /** The test accounts; none when the list cannot be read (fail open, like everything here). */
  async function readTesters(): Promise<string[]> {
    try {
      return await settings.testUsers();
    } catch (err) {
      onError?.(err, 'billing test users unreadable, ignoring them');
      return [];
    }
  }

  /** True when the account is Pro; also true (fail open) when that cannot be found out. */
  async function proOrUnknown(userId: string): Promise<boolean> {
    try {
      return isPro(await store.entitlementsOf(userId), now());
    } catch (err) {
      onError?.(err, 'entitlement unreadable, failing open');
      return true;
    }
  }

  return {
    settings: readSettings,

    async settingsFor(userId) {
      const s = await readSettings();
      if (s.enforced) return s;
      return (await readTesters()).includes(userId) ? { ...s, enforced: true } : s;
    },

    async gate(userId, level) {
      const s = await this.settingsFor(userId);
      if (!s.enforced || level <= s.freeMaxLevel) return null;
      return (await proOrUnknown(userId)) ? null : { level, freeMaxLevel: s.freeMaxLevel };
    },

    async catalogView(userId) {
      const s = userId ? await this.settingsFor(userId) : await readSettings();
      if (!s.enforced) return { enforced: false, freeMaxLevel: s.freeMaxLevel, pro: false };
      const pro = userId ? await proOrUnknown(userId) : false;
      return { enforced: true, freeMaxLevel: s.freeMaxLevel, pro };
    },
  };
}
