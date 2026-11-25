import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PAINTER_CONFIG,
  PAINTER_FILES,
  PAINTER_SOURCE,
} from '../../packages/core/src/net/painter.js';

/** The release zip ships the files the server serves at /painter/ (W0x). */
describe('the server app build ships Painter', () => {
  const build = readFileSync(join(__dirname, 'build.mjs'), 'utf8');

  it('copies every file Painter is served from, from where the server looks for them', () => {
    expect(build).toContain(`'${PAINTER_SOURCE}'`);
    for (const file of [...PAINTER_FILES, PAINTER_CONFIG]) {
      expect(build, file).toContain(`'${file}'`);
    }
  });
});
