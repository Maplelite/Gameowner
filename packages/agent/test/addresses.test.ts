import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addressesFor, Install, networkAddress } from '../src/install.js';

/**
 * The addresses the server app's panel shows (issue 37): one rule, `addressesFor`, for this
 * computer, the home network and the public address, and `info().addresses` is it.
 */

describe('addressesFor', () => {
  it('without a public address, the website or a network: this computer, at /', () => {
    expect(addressesFor({ gamePort: 3456, publicUrl: '', website: false }, null)).toEqual({
      players: 'http://localhost:3456/',
      editor: 'http://localhost:3456/editor/',
      local: 'http://localhost:3456/',
      localEditor: 'http://localhost:3456/editor/',
      network: null,
      networkEditor: null,
    });
  });

  it('with the website on, the game is at /play/, on this computer and the home network', () => {
    expect(addressesFor({ gamePort: 3456, publicUrl: '', website: true }, '192.168.77.23')).toEqual(
      {
        players: 'http://localhost:3456/play/',
        editor: 'http://localhost:3456/editor/',
        local: 'http://localhost:3456/play/',
        localEditor: 'http://localhost:3456/editor/',
        network: 'http://192.168.77.23:3456/play/',
        networkEditor: 'http://192.168.77.23:3456/editor/',
      },
    );
  });

  it('with a public address, players use it and this computer keeps localhost', () => {
    const on = addressesFor(
      { gamePort: 3456, publicUrl: 'https://play.example.com', website: true },
      null,
    );
    expect(on).toMatchObject({
      players: 'https://play.example.com/play/',
      editor: 'https://play.example.com/editor/',
      local: 'http://localhost:3456/play/',
      localEditor: 'http://localhost:3456/editor/',
    });
    const off = addressesFor(
      { gamePort: 3456, publicUrl: 'https://play.example.com', website: false },
      null,
    );
    expect(off).toMatchObject({
      players: 'https://play.example.com/',
      local: 'http://localhost:3456/',
    });
  });
});

describe('Install.info().addresses', () => {
  let home: string;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'addresses-'));
    await mkdir(join(home, 'data'), { recursive: true });
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it('is addressesFor of the saved settings, with the network address the install is given', async () => {
    const install = new Install({ home, appDir: home, networkAddress: () => '10.0.0.5' });
    await install.init();
    await install.saveSettings({ gamePort: 3456, website: true });
    const on = (await install.info()).addresses;
    expect(on).toEqual(addressesFor({ gamePort: 3456, publicUrl: '', website: true }, '10.0.0.5'));
    expect(on.local).toBe('http://localhost:3456/play/');
    await install.saveSettings({ gamePort: 3456, website: false });
    const off = (await install.info()).addresses;
    expect(off.local).toBe('http://localhost:3456/');
    expect(off.network).toBe('http://10.0.0.5:3456/');
  });

  it('without the option reads this computer network address', async () => {
    const install = new Install({ home, appDir: home });
    await install.init();
    await install.saveSettings({ gamePort: 3456, website: true });
    expect((await install.info()).addresses).toEqual(
      addressesFor({ gamePort: 3456, publicUrl: '', website: true }, networkAddress()),
    );
  });
});
