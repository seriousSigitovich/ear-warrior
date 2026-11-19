import { lockedLevelsText } from '../../../src/lib/proCopy';

describe('proCopy', () => {
  it('names the locked levels', () => {
    expect(lockedLevelsText(2)).toBe('Levels 3–9 are part of Pro.');
    expect(lockedLevelsText(3)).toBe('Levels 4–9 are part of Pro.');
  });
  it('a single locked level is not a range', () => {
    expect(lockedLevelsText(8)).toBe('Level 9 is part of Pro.');
  });
});
