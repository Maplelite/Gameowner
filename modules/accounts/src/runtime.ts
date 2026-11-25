import { SigningKeys, type ModuleContext } from '@mmorpg/sdk';

/**
 * What accounts keeps in memory per running module, shared by its services. Only caches:
 * the database is the truth (design 2.5), so a restart or a hot reload rebuilds them.
 */
export interface Runtime {
  /**
   * Whether each account confirmed its email, for the `accounts.verified` condition, which
   * must answer at once (conditions are synchronous). Filled when the account connects to
   * play, signs in or confirms; an account not in it counts as unconfirmed.
   */
  verified: Map<number, boolean>;
  /** Sign-in providers' published keys. */
  keys: SigningKeys;
}

const runtimes = new WeakMap<ModuleContext, Runtime>();

export function runtimeOf(ctx: ModuleContext): Runtime {
  let r = runtimes.get(ctx);
  if (!r) runtimes.set(ctx, (r = { verified: new Map(), keys: new SigningKeys() }));
  return r;
}
