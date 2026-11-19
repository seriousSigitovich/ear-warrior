// What Settings says about the learner's Pro (spec 025 FR-010): one line (plan, trial or renewal), whether there is a Google
// Play subscription to manage, and that restoring is possible. Pure.
import type { EntitlementInfo } from './entitlement';

/** The Google Play page of this app's subscription, where a learner cancels or changes it. */
export const MANAGE_SUBSCRIPTION_URL =
  'https://play.google.com/store/account/subscriptions?sku=ear_warrior_pro&package=com.earwarrior.app';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "20 Nov 2027", in UTC, so the same day reads the same everywhere. */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export interface ProStatus {
  line: string;
  /** There is a Google Play subscription behind it to open and manage. */
  manage: boolean;
  /** "Restore purchases" is offered. */
  restore: boolean;
}

/** The status to show, or null when there is nothing to say (nothing is enforced and the learner has no Pro). */
export function proStatus(info: EntitlementInfo): ProStatus | null {
  if (!info.enforced && !info.pro) return null;
  if (!info.pro) {
    return info.status === 'expired'
      ? { line: 'Pro ended · your progress is kept', manage: false, restore: true }
      : { line: `Free · levels 1–${info.freeMaxLevel}`, manage: false, restore: true };
  }
  if (info.plan === 'owner') {
    return {
      line: info.expiresAt ? `Pro · granted until ${formatDay(info.expiresAt)}` : 'Pro · granted',
      manage: false,
      restore: false,
    };
  }
  const plan = info.plan ?? 'subscription';
  const end = info.expiresAt ? formatDay(info.expiresAt) : null;
  if (info.status === 'grace') {
    return {
      line: 'Pro · payment problem. Update your payment method in Google Play.',
      manage: true,
      restore: false,
    };
  }
  if (info.status === 'trial') {
    return {
      line: end ? `Pro · free trial until ${end}` : 'Pro · free trial',
      manage: true,
      restore: false,
    };
  }
  return {
    line: `Pro · ${plan}${end ? ` · ${info.willRenew ? 'renews' : 'ends'} ${end}` : ''}`,
    manage: true,
    restore: false,
  };
}
