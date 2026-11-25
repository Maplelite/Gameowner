import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The SDK re-exports auth-kit and the SDK is bundled into the browser, so no file here may
// import a Node module or argon2 as a value (only `import type`, which is erased).
describe('auth-kit in a browser bundle', () => {
  it('imports no Node module or argon2 as a value', () => {
    const dir = join(import.meta.dirname, '../src');
    const bad: string[] = [];
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), 'utf8');
      const specifiers = [
        ...[...text.matchAll(/^(?:import|export)\s(?!type\b)[^;]*?from\s+'([^']+)'/gms)].map(
          (m) => m[1]!,
        ),
        ...[...text.matchAll(/^import\s+'([^']+)'/gm)].map((m) => m[1]!),
        ...[...text.matchAll(/\b(?:require|import)\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!),
      ];
      for (const spec of specifiers) {
        if (/^(node:|@node-rs\/)/.test(spec)) bad.push(`${file}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
