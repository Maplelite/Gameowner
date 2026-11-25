import { describe, expect, it } from 'vitest';
import { appBase, appPage, appRoot } from '../src/game/app-base.js';

/** Where the game's pages live: at / normally, at /play when the website is at the front (W0w; /client before 13 November). */
describe('the game at / or at /play', () => {
  it('knows its base from where the page is', () => {
    expect(appBase('/')).toBe('');
    expect(appBase('/account/verify')).toBe('');
    expect(appBase('/play')).toBe('/play');
    expect(appBase('/play/')).toBe('/play');
    expect(appBase('/play/account/verify')).toBe('/play');
    // A path that only starts with the same letters is not the game's base.
    expect(appBase('/plays')).toBe('');
    expect(appBase('/play-old/')).toBe('');
    // The old base is the server's to redirect: the page is never served there.
    expect(appBase('/client/')).toBe('');
  });

  it('names a page of the app under its base', () => {
    expect(appPage('/', '/account/verify')).toBe('/account/verify');
    expect(appPage('/play/', '/account/verify')).toBe('/play/account/verify');
    expect(appPage('/play/account/reset', '/account/sign-in')).toBe('/play/account/sign-in');
  });

  it('names the start page, where a cleaned address goes', () => {
    expect(appRoot('/account/verify')).toBe('/');
    expect(appRoot('/play/account/verify')).toBe('/play/');
  });
});
