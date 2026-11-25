import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checksumFor, platformTarget, ReleaseSource, scrub, SUMS_NAME } from '../src/releases.js';
import {
  fakeReleases,
  TEST_RELEASE_KEY,
  ZIP_NAME,
  type FakeReleases,
} from './support/fake-releases.js';

/** The release source against a local stand-in for GitHub (never the real one). */

const REPO = 'maplelite/kichicreator-releases';
let fake: FakeReleases;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'releases-'));
  fake = await fakeReleases(REPO, [
    { tag: 'server-v1', notes: 'First' },
    { tag: 'server-v2', notes: 'Second' },
    { tag: 'server-v3', noSums: true },
  ]);
});
afterEach(async () => {
  await fake.close();
  await rm(dir, { recursive: true, force: true });
});

const source = (over: Partial<ConstructorParameters<typeof ReleaseSource>[0]> = {}) =>
  new ReleaseSource({ repo: REPO, token: '', api: fake.url, target: 'linux-x64', ...over });

describe('listing the released versions', () => {
  it('lists newest first, with notes, and marks a version with no checksum file', async () => {
    const list = await source().list();
    expect(list.map((r) => r.tag)).toEqual(['server-v3', 'server-v2', 'server-v1']);
    expect(list[1]!.notes).toBe('Second');
    expect(list[0]!.problem).toMatch(/no checksum file/);
    expect(list[1]!.problem).toBeNull();
  });

  it('leaves out drafts, pre-releases and versions with no zip for this platform', async () => {
    const other = source({ target: 'win-x64' });
    expect(await other.list()).toEqual([]);
  });

  it('says what is wrong in words when the repository or the token is wrong', async () => {
    await expect(source({ repo: 'someone/nothing' }).list()).rejects.toThrow(
      /no public repository someone\/nothing/,
    );
    fake.requireToken = 'right-token-1';
    await expect(source().list()).rejects.toThrow(/add a read-only token/);
    await expect(source({ token: 'wrong-token-2' }).list()).rejects.toThrow(/cannot read it/);
    expect(await source({ token: 'right-token-1' }).list()).toHaveLength(3);
  });

  it('never puts the token in an error', async () => {
    const token = 'ghp_secretsecret123';
    const gone = await fakeReleases(REPO);
    const url = gone.url;
    await gone.close();
    const err = await source({ token, api: url })
      .list()
      .catch((e: Error) => e);
    expect((err as Error).message).toMatch(/Could not reach GitHub/);
    expect((err as Error).message).not.toContain(token);
    expect(scrub(`x ${token} y`, token)).toBe('x *** y');
  });
});

describe('downloading and checking', () => {
  it('fetches the zip when it matches its checksum', async () => {
    const [, v2] = [0, (await source().list())[1]!];
    const file = await source().fetchZip(v2, dir);
    expect((await readFile(file)).length).toBeGreaterThan(100);
    expect(await readdir(dir)).toContain(ZIP_NAME);
  });

  it('refuses a download with a changed byte, and keeps nothing', async () => {
    fake.versions.push({ tag: 'server-v4', tamper: true, publishedAt: '2026-11-09T10:00:00Z' });
    const v4 = (await source().list())[0]!;
    await expect(source().fetchZip(v4, dir)).rejects.toThrow(/does not match its checksum/);
    expect(await readdir(dir)).not.toContain(ZIP_NAME);
  });

  it('refuses a zip whose checksum line is wrong', async () => {
    fake.versions.push({ tag: 'server-v4', wrongSum: true, publishedAt: '2026-11-09T10:00:00Z' });
    const v4 = (await source().list())[0]!;
    await expect(source().fetchZip(v4, dir)).rejects.toThrow(/does not match its checksum/);
  });

  it('refuses a version with no checksum file, before it downloads the zip', async () => {
    const v3 = (await source().list())[0]!;
    fake.requests.length = 0;
    await expect(source().fetchZip(v3, dir)).rejects.toThrow(/no checksum file/);
    expect(fake.requests.filter((r) => r.path.includes('zip'))).toEqual([]);
  });

  it('refuses a checksum file that does not list the zip', async () => {
    expect(checksumFor(`${'a'.repeat(64)}  other.zip\n`, ZIP_NAME)).toBeUndefined();
    expect(checksumFor(`${'A'.repeat(64)} *${ZIP_NAME}\n`, ZIP_NAME)).toBe('a'.repeat(64));
    expect(SUMS_NAME).toBe('SHA256SUMS.txt');
  });

  it('sends the token to the API only, never on to the host a download is sent from', async () => {
    fake.requireToken = 'right-token-1';
    fake.redirectDownloads = true;
    const s = source({ token: 'right-token-1' });
    const v2 = (await s.list())[1]!;
    await s.fetchZip(v2, dir);
    const apiCalls = fake.requests.filter((r) => !r.path.startsWith('/blob'));
    const blobCalls = fake.requests.filter((r) => r.path.startsWith('/blob'));
    expect(apiCalls.length).toBeGreaterThan(0);
    expect(apiCalls.every((r) => r.authorization === 'Bearer right-token-1')).toBe(true);
    expect(blobCalls.length).toBe(2); // the checksum file and the zip
    expect(blobCalls.every((r) => r.authorization === undefined)).toBe(true);
    expect(blobCalls.every((r) => r.host?.startsWith('localhost'))).toBe(true);
  });

  it('uses no token for a public repository', async () => {
    const s = source();
    await s.fetchZip((await s.list())[1]!, dir);
    expect(fake.requests.every((r) => r.authorization === undefined)).toBe(true);
  });
});

describe('the platform', () => {
  it('names the two released platforms and refuses any other', () => {
    expect(platformTarget('win32', 'x64')).toBe('win-x64');
    expect(platformTarget('linux', 'x64')).toBe('linux-x64');
    expect(() => platformTarget('darwin', 'arm64')).toThrow(/no released versions/);
  });
});

describe('limits and redirects', () => {
  it('stops after five redirects', async () => {
    fake.redirectForever = true;
    const v2 = (await source().list())[1]!;
    await expect(source().fetchZip(v2, dir)).rejects.toThrow(/Too many redirects/);
  });

  it('refuses a checksum file far bigger than a checksum file is', async () => {
    fake.versions.push({ tag: 'server-v4', bigSums: true, publishedAt: '2026-11-09T10:00:00Z' });
    const v4 = (await source().list())[0]!;
    await expect(source().fetchZip(v4, dir)).rejects.toThrow(/bigger than expected/);
    expect(await readdir(dir)).not.toContain(SUMS_NAME);
  });

  it('stops a download that grows past its limit and deletes the file', async () => {
    const v2 = (await source().list())[1]!;
    await expect(source().download(v2.zip!, join(dir, 'z.zip'), 100)).rejects.toThrow(
      /bigger than expected/,
    );
    expect(await readdir(dir)).not.toContain('z.zip');
  });

  it('leaves no file behind when a download is refused, every time (200 refusals)', async () => {
    // The refusal used to delete the file while the stream was still opening it, so now and
    // then the open finished after the delete and the partial file stayed on disk.
    const v2 = (await source().list())[1]!;
    const left: number[] = [];
    for (let i = 0; i < 200; i++) {
      const file = join(dir, `z-${i}.zip`);
      await expect(source().download(v2.zip!, file, 100)).rejects.toThrow(/bigger than expected/);
      if ((await readdir(dir)).includes(`z-${i}.zip`)) left.push(i);
    }
    expect(left).toEqual([]);
  }, 60_000);

  it('with an https release source, refuses an address or a redirect that is not https', async () => {
    const secure = source({ api: 'https://api.example.test' });
    const v2 = (await source().list())[1]!;
    fake.requests.length = 0;
    await expect(secure.download(v2.zip!, join(dir, 'x.zip'), 1000)).rejects.toThrow(/unencrypted/);
    expect(fake.requests).toEqual([]);
  });
});

describe('signed releases (H5f)', () => {
  it('installs a release signed with the release key and refuses one that is not', async () => {
    await fake.close();
    fake = await fakeReleases(REPO, [
      { tag: 'server-good' },
      { tag: 'server-forged', badSig: true },
      { tag: 'server-unsigned', noSig: true },
    ]);
    const signed = source({ publicKey: TEST_RELEASE_KEY });
    const list = await signed.list();
    const by = (tag: string) => list.find((r) => r.tag === tag)!;
    expect(by('server-good').problem).toBeNull();
    expect(by('server-unsigned').problem).toMatch(/not signed/);
    expect(await signed.fetchZip(by('server-good'), dir)).toMatch(/\.zip$/);
    await expect(signed.fetchZip(by('server-forged'), dir)).rejects.toThrow(/signature/);
    // With no key set (the default until the owner makes one), the checksum alone is checked.
    const plain = await source({ publicKey: '' }).list();
    expect(plain.find((r) => r.tag === 'server-unsigned')!.problem).toBeNull();
  });
});
