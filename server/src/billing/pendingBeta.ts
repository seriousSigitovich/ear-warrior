// Pro promised to an email before its account exists (the landing's Android beta list). The owner saves the list in
// `app_settings`; the first sign-in with a listed email turns it into an owner grant. An account that already has an
// owner row (given, or revoked on purpose) is never touched again.
import { normalizeEmail } from '../auth/email.js';
import { grantByOwner } from './entitlement.js';
import type { BillingStore } from './store.js';

const KEY = 'beta_pending';

export interface PendingBeta {
  /** Lower-cased, trimmed, without repeats. */
  emails: string[];
  /** ISO end of the grant; null = no end. */
  until: string | null;
}

type Kv = Pick<BillingStore, 'getSetting' | 'setSetting'>;

const EMPTY: PendingBeta = { emails: [], until: null };

export async function readPending(store: Pick<BillingStore, 'getSetting'>): Promise<PendingBeta> {
  const v = await store.getSetting(KEY);
  if (!v || typeof v !== 'object') return EMPTY;
  const { emails, until } = v as { emails?: unknown; until?: unknown };
  if (!Array.isArray(emails) || !emails.every((e) => typeof e === 'string')) return EMPTY;
  return { emails: emails as string[], until: typeof until === 'string' ? until : null };
}

export async function setPending(store: Kv, p: PendingBeta, now: Date): Promise<void> {
  const emails = [...new Set(p.emails.map(normalizeEmail).filter(Boolean))];
  await store.setSetting(KEY, { emails, until: p.until }, now);
}

/** True when this sign-in turned a pending email into a Pro grant. */
export async function grantPendingBeta(store: Pick<BillingStore, 'getSetting' | 'entitlement' | 'putEntitlement'>, userId: string, email: string, now: Date): Promise<boolean> {
  const pending = await readPending(store);
  if (!pending.emails.includes(normalizeEmail(email))) return false;
  const until = pending.until ? new Date(pending.until) : null;
  if (until && until.getTime() <= now.getTime()) return false;
  if (await store.entitlement(userId, 'owner')) return false;
  await store.putEntitlement(grantByOwner({ userId, reason: 'beta-lead', until, now }));
  return true;
}
