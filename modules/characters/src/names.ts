/** Rules a character name must follow, compiled from characters_name_rules rows (design 5.2.5). */
export interface NameRules {
  min: number;
  max: number;
  /** The whole name must match. */
  pattern: RegExp;
  /** Lowercase words a name may not be. */
  reserved: Set<string>;
  /** Lowercase words a name may not start with (a staff tag such as GM). */
  prefixes: string[];
  /** Lowercase words a name may not contain. */
  blocked: string[];
}

export type NameProblem = 'too_short' | 'too_long' | 'characters' | 'reserved' | 'blocked';

/**
 * Latin letters A to Z and digits (owner, character-names). NFKC runs first, so full-width
 * letters count as the Latin ones they look like.
 */
export const DEFAULT_PATTERN = '^[A-Za-z0-9]+$';

export const DEFAULT_RULES: NameRules = {
  min: 3,
  max: 12,
  pattern: new RegExp(DEFAULT_PATTERN, 'u'),
  reserved: new Set(),
  prefixes: [],
  blocked: [],
};

export interface NameRuleRow {
  kind: 'length' | 'pattern' | 'reserved' | 'prefix' | 'blocked';
  text: string;
  min: number | null;
  max: number | null;
}

/** Rows override the defaults; with no rows, the defaults apply. */
export function compileNameRules(rows: Iterable<NameRuleRow>): NameRules {
  const rules: NameRules = { ...DEFAULT_RULES, reserved: new Set(), prefixes: [], blocked: [] };
  for (const row of rows) {
    switch (row.kind) {
      case 'length':
        rules.min = row.min ?? rules.min;
        rules.max = row.max ?? rules.max;
        break;
      case 'pattern':
        rules.pattern = new RegExp(row.text, 'u');
        break;
      case 'reserved':
        rules.reserved.add(normalizeName(row.text).toLowerCase());
        break;
      case 'prefix':
        rules.prefixes.push(normalizeName(row.text).toLowerCase());
        break;
      case 'blocked':
        rules.blocked.push(normalizeName(row.text).toLowerCase());
        break;
    }
  }
  return rules;
}

/** NFKC folds look-alike forms (full-width letters, ligatures) into one spelling. */
export function normalizeName(name: string): string {
  return name.normalize('NFKC').trim();
}

/** Digits read as the letters they stand in for (4dm1n), so they cannot hide a word. */
const LOOKS_LIKE: Record<string, string> = {
  '0': 'o',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '8': 'b',
};

/** The lowercase name and its spellings with digits read as letters (1 as i, then as l). */
function readings(lower: string): string[] {
  const letters = lower.replace(/[034578]/g, (d) => LOOKS_LIKE[d]!);
  return [...new Set([lower, letters.replace(/1/g, 'i'), letters.replace(/1/g, 'l')])];
}

/**
 * The first rule the name breaks, or null. Length is checked first, so a designer's
 * pattern only ever runs on a short string. Names compare without case, and reserved and
 * blocked words also match when digits stand in for letters.
 */
export function checkName(rules: NameRules, raw: string): NameProblem | null {
  const name = normalizeName(raw);
  const length = [...name].length;
  if (length < rules.min) return 'too_short';
  if (length > rules.max) return 'too_long';
  if (!rules.pattern.test(name)) return 'characters';
  const ways = readings(name.toLowerCase());
  if (ways.some((w) => rules.reserved.has(w))) return 'reserved';
  if (rules.prefixes.some((p) => ways.some((w) => w.startsWith(p)))) return 'reserved';
  if (rules.blocked.some((word) => ways.some((w) => w.includes(word)))) return 'blocked';
  return null;
}

/**
 * The name rules a new game starts with (owner, character-names): 3 to 12 Latin letters
 * and digits, and staff words: no name starts with GM (GMVera, GM1), staff words appear
 * nowhere in a name, and short ones (dev, mod) only stand alone, so Devon and Model stay
 * fine. The operator adds offensive words as `blocked` rows.
 */
export const SEED_NAME_RULES: (NameRuleRow & { key: string })[] = [
  { key: 'length', kind: 'length', text: '', min: 3, max: 12 },
  { key: 'pattern', kind: 'pattern', text: DEFAULT_PATTERN, min: null, max: null },
  { key: 'prefix-gm', kind: 'prefix', text: 'gm', min: null, max: null },
  ...['owner', 'dev', 'mod', 'system'].map((w) => ({
    key: `reserved-${w}`,
    kind: 'reserved' as const,
    text: w,
    min: null,
    max: null,
  })),
  ...['admin', 'moderator', 'gamemaster', 'staff', 'official', 'support', 'devteam'].map((w) => ({
    key: `blocked-${w}`,
    kind: 'blocked' as const,
    text: w,
    min: null,
    max: null,
  })),
];
