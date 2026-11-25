import { argon2 } from './node.js';

/** The shortest password the accounts module allows by default (its setting can be set from 8 up). */
export const MIN_PASSWORD_LENGTH = 10;

/** An argon2 hash of a password, with the library's default settings. */
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password);
}

/** True when the password matches the stored hash. Never throws for a wrong password. */
export function verifyPassword(stored: string, password: string): Promise<boolean> {
  return argon2.verify(stored, password);
}

let dummy: Promise<string> | undefined;

/**
 * Checks a password against an account that may not exist or may have no password: the
 * work of a real check is done either way (against a hash of nothing), so the time taken
 * does not say whether the account exists. Returns false for a missing hash.
 */
export async function verifyPasswordOrDummy(
  stored: string | null | undefined,
  password: string,
): Promise<boolean> {
  dummy ??= argon2.hash('not a real password');
  const ok = await argon2.verify(stored ?? (await dummy), password);
  return ok && !!stored;
}
