import type { ModuleContext } from '@mmorpg/sdk';
import {
  checkApi,
  checkBranch,
  checkRepo,
  checkToken,
  GitHubError,
  saveToGitHub,
  type SaveOutcome,
} from './github.js';
import type { TreeFile } from './gamefiles.js';
import { EditorFailure } from './service.js';
import { settingsSchema, type EditorSettings } from './settings.js';
import type { GameFiles } from './transfer.js';
import { makeZip } from './zip.js';

/** The last save that made a commit, as the editor shows it. */
export interface LastSave {
  at: string;
  repo: string;
  branch: string;
  commit: string;
  url: string;
  message: string;
  files: { added: number; changed: number; removed: number };
}

export interface SaveStatus {
  world: string;
  repo: string;
  branch: string;
  tokenSet: boolean;
  secretsAvailable: boolean;
  last: LastSave | null;
}

export type SaveResult = SaveOutcome & { message: string; world: string };

const STATUS_OF: Record<string, number> = {
  bad_repo: 400,
  bad_branch: 400,
  bad_api: 400,
  no_token: 422,
  bad_token: 422,
  read_only: 422,
  forbidden: 422,
  no_repo: 422,
  empty_repo: 422,
  rate_limited: 429,
  branch_busy: 409,
  too_big: 422,
  unreachable: 502,
};

/**
 * Save to GitHub (H4b): the published game as readable files, committed to a `content/...`
 * branch through GitHub's API with the Save token (a secret in the settings, never read
 * back, logged or put in an answer). One save at a time. Every save and every refusal is in
 * the audit log.
 */
export class GameSaver {
  private running = false;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly files: GameFiles,
    private readonly now: () => number = Date.now,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  private settings(): Promise<EditorSettings> {
    return this.ctx.settings.get(settingsSchema);
  }

  async status(): Promise<SaveStatus> {
    const s = await this.settings();
    const rows = await this.ctx.db.query<{
      at: Date;
      repo: string;
      branch: string;
      commit_sha: string;
      url: string;
      message: string;
      added: number;
      changed: number;
      removed: number;
    }>(`SELECT * FROM editor_game_saves WHERE game_id = $1 ORDER BY id DESC LIMIT 1`, [
      this.ctx.gameId,
    ]);
    const r = rows[0];
    return {
      world: s.worldName,
      repo: s.github.repo,
      branch: s.github.branch,
      tokenSet: (await this.ctx.secrets.get('github.token')) !== undefined,
      secretsAvailable: this.ctx.config.secretsAvailable,
      last: r
        ? {
            at: r.at.toISOString(),
            repo: r.repo,
            branch: r.branch,
            commit: r.commit_sha,
            url: r.url,
            message: r.message,
            files: { added: r.added, changed: r.changed, removed: r.removed },
          }
        : null,
    };
  }

  /** The message of a save: what was typed, or "Game edits from the <role> server on <date>". */
  private messageOf(typed: string | undefined): string {
    const text = (typed ?? '').trim();
    if (text) return text.slice(0, 500);
    // Never the play address: it is this server's own setting and the message goes to git.
    const date = new Date(this.now()).toISOString().slice(0, 10);
    return `Game edits from the ${this.ctx.serverRole} server on ${date}`;
  }

  /**
   * Exports the published game, compares it with the branch and commits what changed.
   * Nothing is written unless the repository, the branch name and the token pass first.
   */
  async save(actor: string, typed?: string): Promise<SaveResult> {
    if (this.running) {
      throw new EditorFailure(409, 'save_running', {
        message: 'A save is already running. Wait a moment.',
      });
    }
    this.running = true;
    try {
      const s = await this.settings();
      const message = this.messageOf(typed);
      try {
        if (s.github.repo.trim() === '') {
          throw new GitHubError(
            'no_repo',
            'No repository is set. Enter it in Settings, Editor, Save to GitHub, Repo.',
          );
        }
        // Everything is checked before the export is built or anything is written.
        const repo = checkRepo(s.github.repo);
        const branch = checkBranch(s.github.branch);
        const api = checkApi(s.github.api);
        const token = checkToken(await this.ctx.secrets.get('github.token'));
        const { files, info } = await this.files.tree(s.worldName);
        const result = await saveToGitHub(
          {
            api,
            repo,
            branch,
            token,
            root: `game/${s.worldName}`,
            ...(this.fetchImpl && { fetch: this.fetchImpl }),
          },
          { files, stamp: ['game.json'], message },
        );
        if (result.changed) {
          await this.ctx.db.query(
            `INSERT INTO editor_game_saves
               (game_id, repo, branch, commit_sha, url, message, added, changed, removed)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              this.ctx.gameId,
              result.repo,
              result.branch,
              result.commit,
              result.url,
              message,
              result.files.added,
              result.files.changed,
              result.files.removed,
            ],
          );
        }
        await this.ctx.audit.write({
          actor,
          action: result.changed ? 'game.saved' : 'game.save-unchanged',
          target: `github:${repo}@${branch}`,
          data: {
            contentVersion: info.contentVersion,
            ...(result.changed && {
              commit: result.commit,
              files: result.files,
              created: result.created,
              message: message.slice(0, 200),
            }),
          },
        });
        if (result.changed) {
          this.ctx.log.info('game saved to GitHub', {
            repo,
            branch,
            commit: result.commit,
            ...result.files,
          });
        }
        return { ...result, message, world: s.worldName };
      } catch (err) {
        if (err instanceof EditorFailure) throw err;
        if (!(err instanceof GitHubError)) throw err;
        await this.ctx.audit.write({
          actor,
          action: 'game.save-refused',
          target: `github:${s.github.repo}@${s.github.branch}`,
          data: { code: err.code },
        });
        throw new EditorFailure(STATUS_OF[err.code] ?? 502, err.code, { message: err.message });
      }
    } finally {
      this.running = false;
    }
  }

  /** The same files as a zip, with the game's folder as its top folder. */
  async zip(actor: string): Promise<{ name: string; data: Buffer }> {
    // The same one-at-a-time guard as a save: each reads every asset into memory.
    if (this.running) {
      throw new EditorFailure(409, 'save_running', {
        message: 'A save or download is already running. Wait a moment.',
      });
    }
    this.running = true;
    try {
      return await this.makeZipFile(actor);
    } finally {
      this.running = false;
    }
  }

  private async makeZipFile(actor: string): Promise<{ name: string; data: Buffer }> {
    const s = await this.settings();
    const { files, info } = await this.files.tree(s.worldName);
    const at = new Date(this.now());
    const root = `game/${s.worldName}`;
    const entries = files.map((f: TreeFile) => ({ path: `${root}/${f.path}`, data: f.data }));
    await this.ctx.audit.write({
      actor,
      action: 'game.files-exported',
      target: `content-version:${info.contentVersion}`,
      data: { files: files.length },
    });
    return {
      name: `game-${s.worldName}-${at.toISOString().slice(0, 10)}.zip`,
      data: makeZip(entries, at),
    };
  }
}
