import { createHash, createPublicKey, verify } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RELEASE_PUBLIC_KEY } from './release-key.js';

/**
 * Released versions on GitHub (H4): list them, download one, check it against the release's
 * checksum file. Knows nothing of the manager. The token (a read-only one for a private
 * repository) goes only to the GitHub API address and never into a message: every error
 * leaves here with the token cut out of it.
 *
 * Signed releases (docs/design/hub.md 4.5, H5f): the checksum file guards against a damaged or
 * swapped download; its Ed25519 signature (SHA256SUMS.txt.sig, made by the release workflow with
 * the owner's key) guards against someone who can change the release itself. With a public key
 * set (release-key.ts), a release without a good signature is refused.
 */

export const DEFAULT_API = 'https://api.github.com';
/** The zip a platform needs, and the checksum file every release carries. */
export const SUMS_NAME = 'SHA256SUMS.txt';
/** The checksum file's signature: base64 of the raw Ed25519 signature of its bytes. */
export const SIG_NAME = 'SHA256SUMS.txt.sig';
export const zipName = (target: string) => `kichicreator-server-${target}.zip`;

/** The platform this app runs on, as the release zips name it; throws on any other. */
export function platformTarget(platform = process.platform, arch = process.arch): string {
  if (platform === 'win32' && arch === 'x64') return 'win-x64';
  if (platform === 'linux' && arch === 'x64') return 'linux-x64';
  throw new Error(`There are no released versions for ${platform} ${arch}.`);
}

interface Asset {
  name: string;
  size: number;
  /** The API address of the asset (the one a token works with). */
  apiUrl: string;
  /** The public download address. */
  publicUrl: string;
}

export interface Release {
  tag: string;
  name: string;
  notes: string;
  publishedAt: string;
  zip?: Asset;
  sums?: Asset;
  sig?: Asset;
  /** Why this version cannot be installed here, or null. */
  problem: string | null;
}

export interface SourceOptions {
  repo: string;
  token: string;
  /** The GitHub API (tests point it at a local server). */
  api?: string;
  /** The platform's zip name, such as win-x64. */
  target: string;
  /**
   * The zip a release must hold to be listed: the platform's server zip by default, or the
   * website's (`kichicreator-site.zip`), so website releases and game releases list apart.
   */
  asset?: string;
  /** The release key's public half, PEM (default: release-key.ts; tests give their own). */
  publicKey?: string;
}

const NOTES_MAX = 4_000;
const ZIP_MAX = 1_500_000_000;
const SUMS_MAX = 100_000;
const SIG_MAX = 1_000;

/** Whether a signature (base64) is a good Ed25519 signature of the bytes under the key (PEM). */
export function signedBy(bytes: Uint8Array, signature: string, publicKey: string): boolean {
  try {
    const sig = Buffer.from(signature.trim(), 'base64');
    return sig.length === 64 && verify(null, bytes, createPublicKey(publicKey), sig);
  } catch {
    return false;
  }
}

/** Cuts the token out of any text. */
export function scrub(text: string, token: string): string {
  return token ? text.split(token).join('***') : text;
}

export class ReleaseSource {
  private readonly api: string;
  private readonly key: string;

  constructor(private readonly o: SourceOptions) {
    this.api = (o.api ?? DEFAULT_API).replace(/\/+$/, '');
    this.key = o.publicKey ?? RELEASE_PUBLIC_KEY;
  }

  private headers(accept: string, withToken: boolean): Record<string, string> {
    const h: Record<string, string> = {
      accept,
      'user-agent': 'KichiCreator-Server-App',
      'x-github-api-version': '2022-11-28',
    };
    if (withToken && this.o.token) h.authorization = `Bearer ${this.o.token}`;
    return h;
  }

  private fail(message: string): never {
    throw new Error(scrub(message, this.o.token));
  }

  /** The released versions that have a zip for this platform, newest first. */
  async list(): Promise<Release[]> {
    let res: Response;
    try {
      res = await fetch(`${this.api}/repos/${this.o.repo}/releases?per_page=30`, {
        headers: this.headers('application/vnd.github+json', true),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      return this.fail(
        `Could not reach GitHub (${(err as Error).message}). Check the internet connection.`,
      );
    }
    if (res.status === 401) {
      this.fail('GitHub refused the token. Check it under Keys and tokens.');
    }
    if (res.status === 404) {
      this.fail(
        this.o.token
          ? `GitHub has no repository ${this.o.repo}, or the token cannot read it.`
          : `GitHub has no public repository ${this.o.repo}. If it is private, add a read-only token under Keys and tokens.`,
      );
    }
    if (res.status === 403 || res.status === 429) {
      this.fail('GitHub is limiting requests or refusing them. Try again in a few minutes.');
    }
    if (!res.ok) this.fail(`GitHub answered ${res.status}.`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return this.fail('GitHub sent an answer that could not be read.');
    }
    if (!Array.isArray(body)) this.fail('GitHub sent an answer that could not be read.');
    const wanted = this.o.asset ?? zipName(this.o.target);
    const out: Release[] = [];
    for (const raw of body as Record<string, unknown>[]) {
      if (raw.draft === true || raw.prerelease === true) continue;
      if (typeof raw.tag_name !== 'string' || !raw.tag_name) continue;
      const assets = new Map<string, Asset>();
      for (const a of (Array.isArray(raw.assets) ? raw.assets : []) as Record<string, unknown>[]) {
        if (typeof a.name !== 'string' || typeof a.url !== 'string') continue;
        assets.set(a.name, {
          name: a.name,
          size: Number(a.size) || 0,
          apiUrl: a.url,
          publicUrl: typeof a.browser_download_url === 'string' ? a.browser_download_url : a.url,
        });
      }
      const zip = assets.get(wanted);
      if (!zip) continue; // not a server app release (or not built for this platform)
      const sums = assets.get(SUMS_NAME);
      const sig = assets.get(SIG_NAME);
      const unsigned = this.key !== '' && !sig;
      out.push({
        tag: raw.tag_name,
        name: typeof raw.name === 'string' && raw.name ? raw.name : raw.tag_name,
        notes: (typeof raw.body === 'string' ? raw.body : '').slice(0, NOTES_MAX),
        publishedAt: typeof raw.published_at === 'string' ? raw.published_at : '',
        zip,
        sums,
        ...(sig ? { sig } : {}),
        problem: !sums
          ? `This version has no checksum file (${SUMS_NAME}), so it cannot be checked and will not be installed.`
          : unsigned
            ? 'This version is not signed with the release key, so it will not be installed.'
            : null,
      });
    }
    return out.sort(
      (a, b) => b.publishedAt.localeCompare(a.publishedAt) || b.tag.localeCompare(a.tag),
    );
  }

  /**
   * Downloads an asset to a file and returns its SHA-256. A token goes only to the API's own
   * address, and a redirect (GitHub sends the file from another host) is followed without it.
   */
  async download(asset: Asset, file: string, maxBytes: number): Promise<string> {
    const useApi = this.o.token !== '';
    let url = useApi ? asset.apiUrl : asset.publicUrl;
    let res: Response | undefined;
    const secure = new URL(this.api).protocol === 'https:';
    for (let hops = 0; hops < 5; hops++) {
      // With an https release source, nothing (an asset address, a redirect) may leave https:
      // the checksum and the zip would then both travel where someone can swap them together.
      if (secure && new URL(url).protocol !== 'https:') {
        return this.fail(`Refused to download ${asset.name} over an unencrypted address.`);
      }
      const ours = new URL(url).origin === new URL(this.api).origin;
      try {
        res = await fetch(url, {
          headers: this.headers(useApi ? 'application/octet-stream' : '*/*', ours),
          redirect: 'manual',
          signal: AbortSignal.timeout(30 * 60_000),
        });
      } catch (err) {
        return this.fail(`Could not download ${asset.name} (${(err as Error).message}).`);
      }
      const next = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && next) {
        url = new URL(next, url).toString();
        void res.body?.cancel();
        res = undefined;
        continue;
      }
      break;
    }
    if (!res) return this.fail(`Too many redirects while downloading ${asset.name}.`);
    if (!res.ok || !res.body) {
      return this.fail(`Could not download ${asset.name} (GitHub answered ${res.status}).`);
    }
    await mkdir(dirname(file), { recursive: true });
    const hash = createHash('sha256');
    const out = createWriteStream(file, { mode: 0o600 });
    let size = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > maxBytes) this.fail(`${asset.name} is bigger than expected; stopped.`);
        hash.update(chunk);
        if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
      }
      await new Promise<void>((done, fail) =>
        out.end((e?: Error | null) => (e ? fail(e) : done())),
      );
    } catch (err) {
      // The file is removed only once the stream has closed it: a refusal can come while the
      // stream is still opening the file, and a delete before that open finishes would leave
      // the partial download on disk.
      await new Promise<void>((closed) => {
        if (out.closed) return closed();
        out.once('close', () => closed());
        out.destroy();
      });
      await rm(file, { force: true });
      return this.fail((err as Error).message);
    }
    return hash.digest('hex');
  }

  /** Downloads a release's checksum file and returns the SHA-256 it lists for the zip. */
  async expectedHash(release: Release, dir: string): Promise<string> {
    if (!release.sums) this.fail(release.problem ?? 'This version has no checksum file.');
    const file = join(dir, SUMS_NAME);
    await this.download(release.sums, file, SUMS_MAX);
    const bytes = await readFile(file);
    if (this.key !== '') {
      if (!release.sig)
        this.fail('This version is not signed with the release key, so it will not be installed.');
      const sigFile = join(dir, SIG_NAME);
      await this.download(release.sig, sigFile, SIG_MAX);
      if (!signedBy(bytes, await readFile(sigFile, 'utf8'), this.key)) {
        this.fail(
          `The signature of ${release.tag} does not match the release key, so it was refused. Nothing was changed. Tell the person who made the release.`,
        );
      }
    }
    const hash = checksumFor(bytes.toString('utf8'), release.zip!.name);
    if (!hash) {
      this.fail(`The checksum file does not list ${release.zip!.name}, so it cannot be checked.`);
    }
    return hash;
  }

  /** Downloads a release's zip and refuses it unless its SHA-256 is the one in the checksum file. */
  async fetchZip(release: Release, dir: string): Promise<string> {
    const expected = await this.expectedHash(release, dir);
    const file = join(dir, release.zip!.name);
    const actual = await this.download(release.zip!, file, ZIP_MAX);
    if (actual !== expected) {
      await rm(file, { force: true });
      this.fail(
        `The download of ${release.tag} does not match its checksum, so it was thrown away. Nothing was changed. Try again; if it happens again, tell the person who made the release.`,
      );
    }
    return file;
  }
}

/** The SHA-256 a checksum file (sha256sum's format) lists for a file name, or undefined. */
export function checksumFor(sums: string, file: string): string | undefined {
  for (const line of sums.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](\S.*)$/.exec(line.trim());
    if (m && m[2] === file) return m[1]!.toLowerCase();
  }
  return undefined;
}
