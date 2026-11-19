// The words of the locked states (spec 025), in one place so the list, the settings and the paywall say the same thing.
// Pure.

/** "Levels 3–9 are part of Pro." — what a locked melody or level row tells a free learner. */
export function lockedLevelsText(freeMaxLevel: number, maxLevel = 9): string {
  return freeMaxLevel + 1 >= maxLevel
    ? `Level ${maxLevel} is part of Pro.`
    : `Levels ${freeMaxLevel + 1}–${maxLevel} are part of Pro.`;
}

/** What the locked Fixed switch and level picker say: the thing is Pro's, and what the learner has instead. */
export const FIXED_MODE_LOCKED =
  'Choosing a level by hand is part of Pro. Adaptive mode picks the level for you.';
