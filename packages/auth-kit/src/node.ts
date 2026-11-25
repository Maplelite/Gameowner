import type * as NodeCrypto from 'node:crypto';
import type * as NodeModule from 'node:module';
import type * as Argon2 from '@node-rs/argon2';

/**
 * The SDK re-exports this package, and the SDK is also bundled into the browser (the
 * modules' client entries import it). So nothing here may import `node:crypto` or argon2
 * by name at the top: a browser bundle would try to resolve them. They are loaded when first
 * used instead, which only ever happens on the server. In a browser the first call throws.
 */
let cryptoModule: typeof NodeCrypto | undefined;
let argon2Module: typeof Argon2 | undefined;

function builtin<T>(name: string): T {
  const load = (process as { getBuiltinModule?: (id: string) => unknown } | undefined)
    ?.getBuiltinModule;
  if (!load) throw new Error(`${name} is only available on the server`);
  return load.call(process, name) as T;
}

/** `node:crypto`, loaded on first use. */
export const nodeCrypto = new Proxy({} as typeof NodeCrypto, {
  get(_target, key) {
    cryptoModule ??= builtin<typeof NodeCrypto>('node:crypto');
    return cryptoModule[key as keyof typeof NodeCrypto];
  },
});

/** `@node-rs/argon2`, loaded on first use from this package's own dependencies. */
export const argon2 = new Proxy({} as typeof Argon2, {
  get(_target, key) {
    argon2Module ??= builtin<typeof NodeModule>('node:module').createRequire(import.meta.url)(
      '@node-rs/argon2',
    ) as typeof Argon2;
    return argon2Module[key as keyof typeof Argon2];
  },
});
