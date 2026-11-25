import { describe, expect, it } from 'vitest';
import { fieldWords } from '../src/SchemaForm.js';

describe('the PvP settings in plain words (C1)', () => {
  it('read as sentences, not keys', () => {
    expect(fieldWords('honorPerKill')).toBe('Honor for defeating a player (at full share)');
    expect(fieldWords('pvpDeathExpPercent')).toMatch(/^EXP lost on a death to another player/);
    expect(fieldWords('contestHours')).toMatch(/contested land/);
  });
});
