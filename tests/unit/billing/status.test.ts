// Spec 025 FR-010: what Settings says about the learner's Pro — plan, trial or renewal, how to manage it.
import { UNKNOWN_INFO, type EntitlementInfo } from '../../../src/services/billing/entitlement';
import {
  MANAGE_SUBSCRIPTION_URL,
  formatDay,
  proStatus,
} from '../../../src/services/billing/status';

const info = (over: Partial<EntitlementInfo> = {}): EntitlementInfo => ({
  ...UNKNOWN_INFO,
  enforced: true,
  ...over,
});
const pro = (over: Partial<EntitlementInfo> = {}) =>
  info({
    pro: true,
    status: 'active',
    plan: 'yearly',
    expiresAt: '2027-11-20T10:00:00.000Z',
    willRenew: true,
    ...over,
  });

describe('formatDay', () => {
  it('writes a day plainly, in UTC', () => {
    expect(formatDay('2027-11-20T10:00:00.000Z')).toBe('20 Nov 2027');
    expect(formatDay('2026-01-05T23:59:59.000Z')).toBe('5 Jan 2026');
  });
});

describe('proStatus', () => {
  it('shows nothing while nothing is enforced and the learner has no Pro (everyone has everything)', () => {
    expect(proStatus(info({ enforced: false }))).toBeNull();
  });

  it('a free learner: free, with what is free and nothing to manage', () => {
    const s = proStatus(info())!;
    expect(s.line).toBe('Free · levels 1–2');
    expect(s.manage).toBe(false);
    expect(s.restore).toBe(true);
  });

  it('the free line follows the free level', () => {
    expect(proStatus(info({ freeMaxLevel: 3 }))!.line).toBe('Free · levels 1–3');
  });

  it('a trial says when it ends and what comes after', () => {
    const s = proStatus(pro({ status: 'trial', expiresAt: '2026-11-27T10:00:00.000Z' }))!;
    expect(s.line).toBe('Pro · free trial until 27 Nov 2026');
    expect(s.manage).toBe(true);
  });

  it('a subscription says its plan and when it renews', () => {
    expect(proStatus(pro())!.line).toBe('Pro · yearly · renews 20 Nov 2027');
    expect(proStatus(pro({ plan: 'monthly', expiresAt: '2026-12-20T10:00:00.000Z' }))!.line).toBe(
      'Pro · monthly · renews 20 Dec 2026',
    );
  });

  it('a cancelled one says when it ends', () => {
    expect(proStatus(pro({ willRenew: false }))!.line).toBe('Pro · yearly · ends 20 Nov 2027');
  });

  it('a payment problem tells what to do', () => {
    const s = proStatus(pro({ status: 'grace' }))!;
    expect(s.line).toMatch(/payment problem/i);
    expect(s.line).toMatch(/Google Play/);
    expect(s.manage).toBe(true);
  });

  it('a grant from the owner is Pro with no store subscription to manage', () => {
    const s = proStatus(pro({ plan: 'owner', willRenew: false, expiresAt: null }))!;
    expect(s.line).toBe('Pro · granted');
    expect(s.manage).toBe(false);
    expect(
      proStatus(pro({ plan: 'owner', willRenew: false, expiresAt: '2027-01-31T00:00:00.000Z' }))!
        .line,
    ).toBe('Pro · granted until 31 Jan 2027');
  });

  it('an ended Pro says so and that nothing earned is lost', () => {
    const s = proStatus(info({ status: 'expired', plan: 'yearly' }))!;
    expect(s.line).toBe('Pro ended · your progress is kept');
    expect(s.restore).toBe(true);
  });

  it('is shown to a Pro learner even if nothing is enforced yet', () => {
    expect(proStatus(pro({ enforced: false }))).not.toBeNull();
  });
});

describe('MANAGE_SUBSCRIPTION_URL', () => {
  it("opens this app's subscription in Google Play", () => {
    expect(MANAGE_SUBSCRIPTION_URL).toBe(
      'https://play.google.com/store/account/subscriptions?sku=ear_warrior_pro&package=com.earwarrior.app',
    );
  });
});
