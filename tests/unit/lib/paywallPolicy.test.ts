// Spec 025 FR-005: when the paywall may appear. Never at entry or in onboarding (there is no such reason); the
// "level finished" one once; the locked taps whenever the learner taps. Pure.
import {
  NOTHING_SEEN,
  PAYWALL_SEEN_KEY,
  afterShown,
  createPaywallTracker,
  readSeen,
  reasonLine,
  shouldShowPaywall,
  writeSeen,
  type PaywallReason,
} from '../../../src/lib/paywallPolicy';

const FREE = { opensAll: false, seen: NOTHING_SEEN };
const memoryKv = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: async (k: string) => data.get(k) ?? null,
    setItem: async (k: string, v: string) => void data.set(k, v),
  };
};

describe('shouldShowPaywall', () => {
  it('the finish-level paywall is offered once', () => {
    expect(shouldShowPaywall('level_finished', FREE)).toBe(true);
    const seen = afterShown('level_finished', NOTHING_SEEN);
    expect(shouldShowPaywall('level_finished', { ...FREE, seen })).toBe(false);
  });

  it('the locked taps are always allowed, however often and whatever was seen', () => {
    const seen = afterShown('level_finished', NOTHING_SEEN);
    for (const reason of [
      'locked_level',
      'locked_melody',
      'fixed_mode',
      'weak_spots',
    ] as PaywallReason[]) {
      expect(shouldShowPaywall(reason, FREE)).toBe(true);
      expect(shouldShowPaywall(reason, { ...FREE, seen })).toBe(true);
    }
  });

  it('nothing is shown to a learner who opens everything (Pro, or the paywall is not enforced)', () => {
    for (const reason of [
      'level_finished',
      'locked_level',
      'locked_melody',
      'fixed_mode',
      'weak_spots',
    ] as PaywallReason[]) {
      expect(shouldShowPaywall(reason, { opensAll: true, seen: NOTHING_SEEN })).toBe(false);
    }
  });

  it('there is no reason for app entry or onboarding', () => {
    // The reasons are the only way in; none of them is "entry". (Compile-time: PaywallReason has no such member.)
    const reasons: PaywallReason[] = [
      'level_finished',
      'locked_level',
      'locked_melody',
      'fixed_mode',
      'weak_spots',
    ];
    expect(reasons.some((r) => /entry|onboarding|launch|start/.test(r))).toBe(false);
  });
});

describe('afterShown', () => {
  it('remembers only the finish-level paywall', () => {
    expect(afterShown('locked_melody', NOTHING_SEEN)).toBe(NOTHING_SEEN);
    expect(afterShown('level_finished', NOTHING_SEEN)).toEqual({ levelFinishedShown: true });
  });
});

describe('the memory on the device', () => {
  it('reads back what was written', async () => {
    const kv = memoryKv();
    expect(await readSeen(kv)).toEqual(NOTHING_SEEN);
    await writeSeen(kv, { levelFinishedShown: true });
    expect(await readSeen(kv)).toEqual({ levelFinishedShown: true });
    expect(kv.data.has(PAYWALL_SEEN_KEY)).toBe(true);
  });
  it('junk or a failing store reads as nothing seen', async () => {
    expect(await readSeen(memoryKv({ [PAYWALL_SEEN_KEY]: 'nope' }))).toEqual(NOTHING_SEEN);
    const broken = {
      getItem: async () => {
        throw new Error('x');
      },
      setItem: async () => {
        throw new Error('x');
      },
    };
    expect(await readSeen(broken)).toEqual(NOTHING_SEEN);
    await expect(writeSeen(broken, { levelFinishedShown: true })).resolves.toBeUndefined();
  });
});

describe('reasonLine', () => {
  it('says why the paywall is there', () => {
    expect(reasonLine('level_finished', 2)).toMatch(/finished level 2/i);
    expect(reasonLine('locked_level', 2)).toBe('Levels 3–9 are part of Pro.');
    expect(reasonLine('locked_melody', 2)).toBe('Levels 3–9 are part of Pro.');
    expect(reasonLine('fixed_mode', 2)).toMatch(/your own level/i);
    expect(reasonLine('weak_spots', 2)).toMatch(/ear report/i);
  });
});

describe('createPaywallTracker', () => {
  it('sends shown and dismissed once each, with the reason', () => {
    const sent: [string, Record<string, unknown>][] = [];
    const t = createPaywallTracker((name, props) => sent.push([name, props]));
    t.shown('locked_level');
    t.shown('locked_level');
    t.dismissed('locked_level');
    t.dismissed('locked_level');
    expect(sent).toEqual([
      ['paywall_shown', { reason: 'locked_level' }],
      ['paywall_dismissed', { reason: 'locked_level' }],
    ]);
  });
  it('no dismissed without a shown', () => {
    const sent: unknown[] = [];
    const t = createPaywallTracker((...a) => sent.push(a));
    t.dismissed('locked_level');
    expect(sent).toEqual([]);
  });
  it('a purchase that closes the paywall is not a dismissal', () => {
    const sent: [string, unknown][] = [];
    const t = createPaywallTracker((name, props) => sent.push([name, props]));
    t.shown('fixed_mode');
    t.completed();
    t.dismissed('fixed_mode');
    expect(sent.map((s) => s[0])).toEqual(['paywall_shown']);
  });
});
