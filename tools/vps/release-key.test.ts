import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RELEASE_PUBLIC_KEY } from '../../packages/agent/src/release-key.js';

/** The install script and the app check releases against the same key (H5f). */
describe('the release key', () => {
  it('is the same in install.sh and the app', () => {
    const script = readFileSync(new URL('./install.sh', import.meta.url), 'utf8');
    const m = /^RELEASE_PUBLIC_KEY='([^']*)'$/m.exec(script);
    expect(m, 'install.sh sets RELEASE_PUBLIC_KEY').not.toBeNull();
    expect(m![1]!.trim()).toBe(RELEASE_PUBLIC_KEY.trim());
  });
});
