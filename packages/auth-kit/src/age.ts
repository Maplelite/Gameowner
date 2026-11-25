import { COUNTRIES } from './countries.js';

export type AgeRefusal = 'invalid_birth_date' | 'invalid_country' | 'age_refused';

const COUNTRY_SET = new Set(COUNTRIES);
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The age check at sign-up: the player's age on today's date (UTC) must reach the country's
 * minimum, else the general one (a country's age only ever raises the general one). Returns
 * the reason it refuses, or null when the player may sign up. Nothing is stored.
 */
export function ageCheck(
  birthDate: string,
  country: string,
  rules: { minimumAge: number; minimumAgeByCountry: Record<string, number> },
  today = new Date(),
): AgeRefusal | null {
  const m = DATE.exec(birthDate);
  const [year, month, day] = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
  const born = new Date(Date.UTC(year, month - 1, day));
  if (
    !m ||
    born.getUTCFullYear() !== year ||
    born.getUTCMonth() !== month - 1 ||
    born.getUTCDate() !== day ||
    born.getTime() > today.getTime() ||
    today.getUTCFullYear() - year > 130
  ) {
    return 'invalid_birth_date';
  }
  if (!COUNTRY_SET.has(country)) return 'invalid_country';
  const birthday =
    today.getUTCMonth() > month - 1 ||
    (today.getUTCMonth() === month - 1 && today.getUTCDate() >= day);
  const age = today.getUTCFullYear() - year - (birthday ? 0 : 1);
  if (age < Math.max(rules.minimumAge, rules.minimumAgeByCountry[country] ?? 0)) {
    return 'age_refused';
  }
  return null;
}
