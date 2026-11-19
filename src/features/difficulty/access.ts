// Spec 025 (FR-019, plan D1): what the ladder may do for a learner without Pro. While the paywall is enforced a free
// learner is in Adaptive mode only and the ladder stops at the free level; reaching its end is the "level 2 finished"
// moment. What the learner had saved (their Fixed choice, a higher adaptive level) is never overwritten, so it is
// there again when they return to Pro. Pure: no IO, no clock.
import { AttemptOutcome, DifficultySettings } from '../../models';
import { MAX_RANK, applyAttempt } from './adapt';

export interface LevelAccess {
  /** True for a free learner while the paywall is enforced. */
  limited: boolean;
  /** Levels up to this are free. */
  freeMaxLevel: number;
}

/** No limit: Pro, a build or a server that does not enforce the paywall yet. */
export const FULL_ACCESS: LevelAccess = { limited: false, freeMaxLevel: MAX_RANK };

export function levelAccess(e: {
  pro: boolean;
  enforced: boolean;
  freeMaxLevel: number;
}): LevelAccess {
  return { limited: e.enforced && !e.pro, freeMaxLevel: e.freeMaxLevel };
}

export function canPlayLevel(level: number, access: LevelAccess): boolean {
  return !access.limited || level <= access.freeMaxLevel;
}

/** The settings in effect: a free learner is Adaptive, at no more than the free level. The saved value is untouched. */
export function effectiveSettings(
  settings: DifficultySettings,
  access: LevelAccess,
): DifficultySettings {
  if (!access.limited) return settings;
  return {
    ...settings,
    mode: 'adaptive',
    adaptiveRank: Math.min(settings.adaptiveRank, access.freeMaxLevel),
  };
}

/**
 * One finished attempt, folded the way `applyAttempt` does but inside the free levels. `blocked` is true when the
 * ladder would have gone past the free level (the learner finished it): the level stays and the streak restarts.
 * `settings` is what to store: it keeps the learner's saved mode and any saved level above the cap.
 */
export function applyAttemptWithAccess(
  before: DifficultySettings,
  outcome: AttemptOutcome,
  access: LevelAccess,
): { settings: DifficultySettings; blocked: boolean } {
  if (!access.limited) return { settings: applyAttempt(before, outcome), blocked: false };
  const eff = effectiveSettings(before, access);
  const next = applyAttempt(eff, outcome);
  if (next === eff) return { settings: before, blocked: false };
  const blocked = next.adaptiveRank > access.freeMaxLevel;
  // A real move inside the free levels is stored; a stop at the cap, or a streak that has not moved the level, keeps
  // what was saved (which may be above the cap for someone who had Pro).
  const moved = next.adaptiveRank !== eff.adaptiveRank && !blocked;
  const adaptiveRank = moved
    ? next.adaptiveRank
    : before.adaptiveRank > access.freeMaxLevel
      ? before.adaptiveRank
      : eff.adaptiveRank;
  return {
    settings: { ...next, mode: before.mode, fixedRank: before.fixedRank, adaptiveRank },
    blocked,
  };
}
