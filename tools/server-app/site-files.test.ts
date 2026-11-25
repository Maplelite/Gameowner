import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_FILES, SITE_SOURCE } from '../../packages/core/src/net/site.js';

/**
 * The release zip ships the game's own website (packages/site) beside Painter, so a release and a
 * reinstall serve it at `/`.
 */
describe('the server app build ships the game website', () => {
  const build = readFileSync(join(__dirname, 'build.mjs'), 'utf8');
  const root = join(__dirname, '..', '..');

  it('copies the page and every file the server serves of the website, from where the server looks', () => {
    expect(build).toContain(`'${SITE_SOURCE}'`);
    for (const file of ['index.html', ...SITE_FILES]) {
      expect(build, file).toContain(`'${file}'`);
      expect(existsSync(join(root, SITE_SOURCE, file)), file).toBe(true);
    }
  });

  it('ships the art with its credits', () => {
    for (const file of [
      'assets/CREDITS.md',
      'assets/art/CREDITS.md',
      'assets/art/town.webp',
      'assets/font/OFL.txt',
    ]) {
      expect(existsSync(join(root, SITE_SOURCE, file)), file).toBe(true);
    }
  });
});
