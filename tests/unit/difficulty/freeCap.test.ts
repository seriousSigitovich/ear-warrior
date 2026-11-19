// Spec 025 (FR-019, plan D1): a free learner is in Adaptive mode only, the ladder stops at the free level, and what the
// learner had saved is never thrown away. Pure.
import { AttemptOutcome, DifficultySettings } from '../../../src/models';
import { DEFAULT_DIFFICULTY_SETTINGS, effectiveRank } from '../../../src/features/difficulty/adapt';
import {
  FULL_ACCESS,
  applyAttemptWithAccess,
  canPlayLevel,
  effectiveSettings,
  levelAccess,
} from '../../../src/features/difficulty/access';

const settings = (patch: Partial<DifficultySettings> = {}): DifficultySettings => ({
  ...DEFAULT_DIFFICULTY_SETTINGS,
  ...patch,
});
const FREE = levelAccess({ pro: false, enforced: true, freeMaxLevel: 2 });
const CORRECT: AttemptOutcome = { verdict: 'correct', graded: true, isFirstAttemptOnMelody: true };
const WRONG: AttemptOutcome = { ...CORRECT, verdict: 'incorrect' };

function feed(start: DifficultySettings, outcomes: AttemptOutcome[], access = FREE) {
  let s = start;
  let blocked = false;
  for (const o of outcomes) {
    const r = applyAttemptWithAccess(s, o, access);
    s = r.settings;
    blocked ||= r.blocked;
  }
  return { settings: s, blocked };
}

describe('levelAccess', () => {
  it('limits only a free learner while the paywall is enforced', () => {
    expect(levelAccess({ pro: false, enforced: true, freeMaxLevel: 2 })).toEqual({
      limited: true,
      freeMaxLevel: 2,
    });
    expect(levelAccess({ pro: true, enforced: true, freeMaxLevel: 2 }).limited).toBe(false);
    expect(levelAccess({ pro: false, enforced: false, freeMaxLevel: 2 }).limited).toBe(false);
  });
  it('canPlayLevel: the free levels for everyone, the rest for Pro', () => {
    expect(canPlayLevel(2, FREE)).toBe(true);
    expect(canPlayLevel(3, FREE)).toBe(false);
    expect(canPlayLevel(9, FULL_ACCESS)).toBe(true);
  });
});

describe('effectiveSettings', () => {
  it('leaves a Pro (or unlimited) learner as they are', () => {
    const s = settings({ mode: 'fixed', fixedRank: 7, adaptiveRank: 5 });
    expect(effectiveSettings(s, FULL_ACCESS)).toBe(s);
  });
  it('a free learner is Adaptive whatever was saved, at no more than the free level', () => {
    const e = effectiveSettings(settings({ mode: 'fixed', fixedRank: 7, adaptiveRank: 5 }), FREE);
    expect(e.mode).toBe('adaptive');
    expect(effectiveRank(e)).toBe(2);
  });
  it('a free learner below the cap keeps their level', () => {
    expect(effectiveRank(effectiveSettings(settings({ adaptiveRank: 1 }), FREE))).toBe(1);
  });
  it('does not change the saved value', () => {
    const s = settings({ mode: 'fixed', fixedRank: 7 });
    effectiveSettings(s, FREE);
    expect(s.mode).toBe('fixed');
    expect(s.fixedRank).toBe(7);
  });
});

describe('applyAttemptWithAccess', () => {
  it('is the plain reducer for an unlimited learner', () => {
    const r = feed(settings({ adaptiveRank: 2 }), [CORRECT, CORRECT, CORRECT], FULL_ACCESS);
    expect(r.settings.adaptiveRank).toBe(3);
    expect(r.blocked).toBe(false);
  });

  it('raises a free learner below the cap as usual', () => {
    const r = feed(settings({ adaptiveRank: 1 }), [CORRECT, CORRECT, CORRECT]);
    expect(r.settings.adaptiveRank).toBe(2);
    expect(r.blocked).toBe(false);
  });

  it('three flawless melodies at the cap are blocked: the level stays, the streak restarts (D1)', () => {
    const r = feed(settings({ adaptiveRank: 2 }), [CORRECT, CORRECT]);
    expect(r.blocked).toBe(false);
    const third = applyAttemptWithAccess(r.settings, CORRECT, FREE);
    expect(third.blocked).toBe(true);
    expect(third.settings.adaptiveRank).toBe(2);
    expect(third.settings.streakCount).toBe(0);
  });

  it('a miss streak still lowers a free learner', () => {
    const r = feed(settings({ adaptiveRank: 2 }), [WRONG, WRONG]);
    expect(r.settings.adaptiveRank).toBe(1);
    expect(r.blocked).toBe(false);
  });

  it('an ineligible attempt changes nothing', () => {
    const s = settings({ adaptiveRank: 2 });
    const r = applyAttemptWithAccess(s, { ...CORRECT, isFirstAttemptOnMelody: false }, FREE);
    expect(r.settings).toBe(s);
    expect(r.blocked).toBe(false);
  });

  it('what was saved above the cap is kept when the ladder is blocked, with the saved mode', () => {
    const before = settings({ mode: 'fixed', fixedRank: 6, adaptiveRank: 5 });
    const r = feed(before, [CORRECT, CORRECT, CORRECT]);
    expect(r.blocked).toBe(true);
    expect(r.settings.adaptiveRank).toBe(5);
    expect(r.settings.fixedRank).toBe(6);
    expect(r.settings.mode).toBe('fixed');
  });

  it('a learner saved above the cap who then misses twice drops to the level they play at', () => {
    const r = feed(settings({ adaptiveRank: 5 }), [WRONG, WRONG]);
    expect(r.settings.adaptiveRank).toBe(1);
  });
});

describe('when Pro ends (spec 025, FR-011/FR-019)', () => {
  const lapsed = settings({ mode: 'fixed', fixedRank: 7, adaptiveRank: 5 });

  it('the learner is back in Adaptive mode at the free level, and what they chose is still saved', () => {
    const e = effectiveSettings(lapsed, FREE);
    expect(e.mode).toBe('adaptive');
    expect(effectiveRank(e)).toBe(2);
    expect(lapsed.mode).toBe('fixed');
    expect(lapsed.fixedRank).toBe(7);
    expect(lapsed.adaptiveRank).toBe(5);
  });

  it('on return to Pro the saved Fixed choice is in effect again', () => {
    const back = levelAccess({ pro: true, enforced: true, freeMaxLevel: 2 });
    const e = effectiveSettings(lapsed, back);
    expect(e.mode).toBe('fixed');
    expect(effectiveRank(e)).toBe(7);
  });
});
