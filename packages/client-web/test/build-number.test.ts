import { describe, expect, it } from 'vitest';
import { buildNumber } from '../build-number.js';

describe('the client build number (B3.10b)', () => {
  it('numbers each new build higher than the one before, and the dev server 1', () => {
    const at = Date.UTC(2026, 9, 30, 12, 0);
    const first = buildNumber('build', {}, at);
    expect(first).toBe(Math.floor((at - Date.UTC(2026, 0, 1)) / 60_000));
    // A build a minute later is higher, so raising the minimum to it refuses the first.
    expect(buildNumber('build', {}, at + 60_000)).toBe(first + 1);
    expect(buildNumber('serve', {}, at)).toBe(1);
  });

  it('takes the number a deploy sets, and ignores one that is no number', () => {
    expect(buildNumber('build', { CLIENT_BUILD: '420' })).toBe(420);
    expect(buildNumber('serve', { VITE_CLIENT_BUILD: '7' })).toBe(7);
    expect(buildNumber('serve', { CLIENT_BUILD: 'next' })).toBe(1);
  });
});
