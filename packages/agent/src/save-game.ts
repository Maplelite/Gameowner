/**
 * Save to GitHub from the panel (H4b): this app only relays. The game runs the save with the
 * repository, branch and Save token from the editor's settings (the token never reaches this
 * app or its page), through its local door (`POST /local-admin/save-game` and
 * `/local-admin/game-zip`, the same door and bearer token as the announcement).
 */

/**
 * A first save of a game with many pictures makes one request per picture, and GitHub may make
 * each wait a minute or more: the save is given half an hour before the panel gives up.
 */
const SAVE_WAIT_MS = 30 * 60_000;
const ZIP_WAIT_MS = 5 * 60_000;

export interface GameSavesOptions {
  port(): number;
  token(): string;
  running(): boolean;
  log(line: string): void;
}

/** What the panel shows about the last save that made a commit. */
export interface LastSave {
  at: string;
  url: string;
  files: number;
}

export class GameSaves {
  last: LastSave | null = null;
  private saving = false;

  constructor(private readonly o: GameSavesOptions) {}

  /** Calls the door; a refusal comes back as the sentence the editor would show. */
  private async door(path: string, body: unknown, waitMs: number): Promise<Response> {
    if (!this.o.running()) throw new Error('The server is not running.');
    let res: Response;
    try {
      res = await fetch(`http://127.0.0.1:${this.o.port()}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.o.token()}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(waitMs),
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new Error(
          'This is taking very long (GitHub may be slowing the save down). The game may still finish it: look at the branch on GitHub before pressing Save again.',
        );
      }
      throw err;
    }
    if (res.ok) return res;
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message || `The game did not take the request (${res.status}).`);
  }

  /** Saves the published game; the answer says whether a commit was made and links to it. */
  async save(message: unknown): Promise<Record<string, unknown>> {
    if (this.saving) throw new Error('A save is already running. Wait a moment.');
    this.saving = true;
    try {
      const res = await this.door(
        '/local-admin/save-game',
        {
          message: String(message ?? '').slice(0, 500),
        },
        SAVE_WAIT_MS,
      );
      const result = (await res.json()) as {
        changed: boolean;
        url?: string;
        files?: { added: number; changed: number; removed: number };
      };
      if (result.changed && result.url) {
        const f = result.files;
        this.last = {
          at: new Date().toISOString(),
          url: result.url,
          files: f ? f.added + f.changed + f.removed : 0,
        };
        this.o.log(`The game was saved to GitHub: ${result.url}`);
      } else {
        this.o.log('Save to GitHub: nothing had changed.');
      }
      return result as Record<string, unknown>;
    } finally {
      this.saving = false;
    }
  }

  /** The published game as a zip of readable files. */
  async zip(): Promise<{ name: string; data: Buffer }> {
    const res = await this.door('/local-admin/game-zip', {}, ZIP_WAIT_MS);
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1];
    return { name: name ?? 'game.zip', data: Buffer.from(await res.arrayBuffer()) };
  }
}
