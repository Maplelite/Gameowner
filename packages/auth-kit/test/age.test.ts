import { describe, expect, it } from 'vitest';
import { ageCheck } from '../src/index.js';

const rules = { minimumAge: 13, minimumAgeByCountry: { DE: 16 } };
const today = new Date(Date.UTC(2026, 10, 8));

describe('ageCheck', () => {
  it('accepts a player past the minimum, on the birthday itself', () => {
    expect(ageCheck('2013-11-08', 'US', rules, today)).toBeNull();
    expect(ageCheck('2013-11-09', 'US', rules, today)).toBe('age_refused');
  });
  it('lets a country raise the age but never lower it', () => {
    expect(ageCheck('2012-01-01', 'DE', rules, today)).toBe('age_refused');
    expect(ageCheck('2010-01-01', 'DE', rules, today)).toBeNull();
    expect(
      ageCheck('2012-01-01', 'US', { minimumAge: 13, minimumAgeByCountry: { US: 5 } }, today),
    ).toBeNull();
  });
  it('refuses bad dates and countries', () => {
    for (const d of ['', '2020-02-30', '2030-01-01', '1800-01-01', 'x']) {
      expect(ageCheck(d, 'US', rules, today), d).toBe('invalid_birth_date');
    }
    expect(ageCheck('2000-01-01', 'ZZ', rules, today)).toBe('invalid_country');
  });
});
