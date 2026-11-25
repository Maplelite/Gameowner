import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { ModuleContext, ValidationIssue } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { maps, type WorldApi } from '@mmorpg/module-core-world';

/** Where a test play starts: a map and a point on it, in pixels. */
export interface Spot {
  mapId: number;
  x: number;
  y: number;
}

/** One person in a test play: their test character. */
export interface TestPlayer {
  characterId: number;
  name: string;
}

/**
 * A test play (B4.8b): the game on the editor's unpublished drafts, in a private copy of
 * the world that only the person who started it and the staff they invite can enter.
 */
export interface TestPlay {
  /** The world copy's id. */
  id: string;
  /** The invite code: staff who have it (and `editor.play`) may join. */
  code: string;
  owner: number;
  start: Spot;
  /** Each member's test character, by account. */
  members: Map<number, TestPlayer>;
  createdAt: number;
  /** Since when nobody is in it (it closes after `testPlayIdleSeconds`); null while played. */
  emptySince: number | null;
  ending: boolean;
}

/** A refused test play request: the HTTP status and a code. */
export class TestPlayFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

/** What a member needs to enter: the test character, and where it starts. */
export interface TestPlayView {
  id: string;
  code: string;
  owner: boolean;
  characterId: number;
  name: string;
  start: Spot;
}

const sameCode = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Test plays (B4.8b): "play from here" in the editor. Each runs on a snapshot of the drafts
 * as saved when it started, in a core-world copy whose spaces live apart from the live
 * world: live players never see it, portals stay inside it, a publish does not switch it,
 * and only its members download its maps. Each member plays a test character of their own
 * (characters' `createTest`), never one of theirs, so nothing done in a test reaches a
 * live character. One test play per person at a time: a new one ends the last. It ends
 * when stopped, a while after the last player leaves, or when the server stops; then its
 * characters go.
 */
export class TestPlays {
  private readonly plays = new Map<string, TestPlay>();
  private readonly byCharacter = new Map<number, string>();
  /** Starts under way, by account: one at a time, so a person never has two test plays. */
  private readonly starting = new Map<number, Promise<unknown>>();
  /** Joins under way, by test play and account: a double click makes one character. */
  private readonly joining = new Map<string, Promise<TestPlayer>>();

  constructor(
    private readonly ctx: ModuleContext,
    /** Takes the play's characters out of the world (sessions' leave), and closes them. */
    private readonly evict: (characterIds: number[], reason: string) => Promise<void>,
    private readonly now: () => number = Date.now,
  ) {}

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /** The test play a character belongs to, if it is a test character. */
  of(characterId: number): TestPlay | undefined {
    const id = this.byCharacter.get(characterId);
    return id === undefined ? undefined : this.plays.get(id);
  }

  get(id: string): TestPlay | undefined {
    return this.plays.get(id);
  }

  /** Whether a test play is still on: not ended and not ending. */
  isOpen(play: TestPlay): boolean {
    return !play.ending && this.plays.get(play.id) === play;
  }

  /** Whether a character belongs to a test play of this process that is still on. */
  holds(characterId: number): boolean {
    const play = this.of(characterId);
    return play !== undefined && this.isOpen(play);
  }

  /** Test plays the account is in. */
  list(accountId: number): TestPlay[] {
    return [...this.plays.values()].filter((p) => p.members.has(accountId));
  }

  private view(play: TestPlay, accountId: number): TestPlayView {
    const m = play.members.get(accountId)!;
    return {
      id: play.id,
      code: play.code,
      owner: play.owner === accountId,
      characterId: m.characterId,
      name: m.name,
      start: play.start,
    };
  }

  /**
   * Starts a test play at a spot of a draft map, in pixels (a fraction counts as the pixel
   * it is in). The drafts are read as saved now; one that does not fit its schema is left
   * out, and every problem publish would find is returned beside it (the test plays anyway,
   * as a test run should). Only once the new one can start does the person's last one end.
   */
  async start(
    accountId: number,
    at: Spot,
  ): Promise<{ play: TestPlayView; issues: ValidationIssue[] }> {
    const before = this.starting.get(accountId) ?? Promise.resolve();
    const run = before.catch(() => undefined).then(() => this.startNow(accountId, at));
    this.starting.set(accountId, run);
    try {
      return await run;
    } finally {
      if (this.starting.get(accountId) === run) this.starting.delete(accountId);
    }
  }

  private async startNow(
    accountId: number,
    at: Spot,
  ): Promise<{ play: TestPlayView; issues: ValidationIssue[] }> {
    const { snapshot, skipped } = await this.ctx.content.draftSnapshot();
    const map = snapshot.get(maps, at.mapId);
    if (!map) throw new TestPlayFailure(404, 'no_map');
    // Checked as stored: the pixel the spot is in.
    const x = Math.floor(at.x);
    const y = Math.floor(at.y);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x >= map.width * map.tile_size ||
      y >= map.height * map.tile_size
    ) {
      throw new TestPlayFailure(400, 'bad_spot');
    }
    const world = this.world();
    const copy = world.openCopy(snapshot);
    try {
      // Opened now, so a map whose layers do not decode is refused here.
      let space;
      try {
        space = world.copyField(copy.id, at.mapId);
      } catch {
        throw new TestPlayFailure(422, 'map_invalid');
      }
      if (world.instance(space.id)!.grid.solidAt(x, y)) {
        throw new TestPlayFailure(400, 'spot_blocked');
      }
    } catch (err) {
      world.closeCopy(copy.id);
      throw err;
    }
    // A refused start leaves the last one running; this one replaces it.
    for (const p of this.list(accountId))
      if (p.owner === accountId) await this.end(p.id, 'replaced');
    const play: TestPlay = {
      id: copy.id,
      code: randomBytes(12).toString('base64url'),
      owner: accountId,
      start: { mapId: at.mapId, x, y },
      members: new Map(),
      createdAt: this.now(),
      emptySince: this.now(),
      ending: false,
    };
    this.plays.set(play.id, play);
    try {
      await this.addMember(play, accountId);
    } catch (err) {
      await this.end(play.id, 'failed');
      throw err;
    }
    await this.ctx.audit.write({
      actor: `account:${accountId}`,
      action: 'test-play.started',
      target: `test-play:${play.id}`,
      data: { ...play.start, skipped: skipped.length },
    });
    this.ctx.log.info('test play started', { id: play.id, accountId, ...play.start });
    return { play: this.view(play, accountId), issues: await this.problems(skipped) };
  }

  /**
   * What publish would refuse or warn about in the drafts, beside the rows the test left
   * out, each once. A check that cannot run (a draft of a newer schema) leaves the left-out
   * rows: the test plays anyway.
   */
  private async problems(skipped: ValidationIssue[]): Promise<ValidationIssue[]> {
    let found: ValidationIssue[] = [];
    try {
      found = await this.ctx.content.validate();
    } catch (err) {
      this.ctx.log.warn('the drafts could not be checked for a test play', { err: String(err) });
    }
    const seen = new Set<string>();
    return [...skipped, ...found].filter((i) => {
      const id = `${i.severity}|${i.contentType ?? ''}|${i.key ?? ''}|${i.message}`;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  /** The member's test character, made once even when two joins come at once. */
  private addMember(play: TestPlay, accountId: number): Promise<TestPlayer> {
    const had = play.members.get(accountId);
    if (had) return Promise.resolve(had);
    const key = `${play.id}:${accountId}`;
    let pending = this.joining.get(key);
    if (!pending) {
      pending = this.makeMember(play, accountId).finally(() => this.joining.delete(key));
      this.joining.set(key, pending);
    }
    return pending;
  }

  private async makeMember(play: TestPlay, accountId: number): Promise<TestPlayer> {
    const name = `Test ${randomInt(1000, 10_000)}`;
    const created = await this.chars().service.createTest(accountId, name, play.start);
    if (!this.isOpen(play)) {
      // It ended while the character was made: nobody plays it.
      await this.chars().service.removeTest(created.id);
      throw new TestPlayFailure(404, 'not_found');
    }
    const member = { characterId: created.id, name: created.name };
    play.members.set(accountId, member);
    this.byCharacter.set(created.id, play.id);
    this.world().copy(play.id)?.members.add(accountId);
    return member;
  }

  /** Staff invited with the code join with a test character of their own. */
  async join(id: string, code: string, accountId: number): Promise<TestPlayView> {
    const play = this.plays.get(id);
    if (!play || !this.isOpen(play) || !sameCode(code, play.code))
      throw new TestPlayFailure(404, 'not_found');
    const fresh = !play.members.has(accountId) && !this.joining.has(`${play.id}:${accountId}`);
    await this.addMember(play, accountId);
    if (fresh) {
      await this.ctx.audit.write({
        actor: `account:${accountId}`,
        action: 'test-play.joined',
        target: `test-play:${play.id}`,
      });
    }
    return this.view(play, accountId);
  }

  /** A member entered; the play is in use. */
  entered(characterId: number): void {
    const play = this.of(characterId);
    if (play) play.emptySince = null;
  }

  /** A member left; with nobody left in, the play waits `testPlayIdleSeconds`, then ends. */
  left(characterId: number, stillIn: (id: number) => boolean): void {
    const play = this.of(characterId);
    if (!play) return;
    if ([...play.members.values()].some((m) => stillIn(m.characterId))) return;
    play.emptySince = this.now();
  }

  /**
   * Ends a test play: its players leave the world (their connections close with
   * `test_play_ended`), its copy closes, and its test characters go. An entry or a join
   * still under way finds it ended and is refused.
   */
  async end(id: string, reason: string): Promise<boolean> {
    const play = this.plays.get(id);
    if (!play || play.ending) return false;
    play.ending = true;
    const characters = [...play.members.values()].map((m) => m.characterId);
    try {
      await this.evict(characters, reason);
    } catch (err) {
      // The copy closes all the same: nobody can be in it once it is gone.
      this.ctx.log.error('taking the players out of a test play failed', { id, err: String(err) });
    }
    this.world().closeCopy(id);
    for (const characterId of characters) {
      this.byCharacter.delete(characterId);
      try {
        await this.chars().service.removeTest(characterId);
      } catch (err) {
        // Left for the sweep of characters a stopped test left behind.
        this.ctx.log.error('removing a test play character failed', {
          characterId,
          err: String(err),
        });
      }
    }
    this.plays.delete(id);
    await this.ctx.audit.write({
      actor: `account:${play.owner}`,
      action: 'test-play.ended',
      target: `test-play:${id}`,
      data: { reason, players: characters.length },
    });
    this.ctx.log.info('test play ended', { id, reason });
    return true;
  }

  /**
   * Ends test plays nobody has been in for `idleSeconds`, and tells characters that the
   * others are still on, so no process takes their characters for left behind.
   */
  async sweep(idleSeconds: number): Promise<void> {
    const now = this.now();
    for (const p of [...this.plays.values()]) {
      if (p.emptySince !== null && now - p.emptySince >= idleSeconds * 1000) {
        await this.end(p.id, 'idle');
      }
    }
    const open = [...this.plays.values()].filter((p) => this.isOpen(p));
    await this.chars().service.keepTests(
      open.flatMap((p) => [...p.members.values()].map((m) => m.characterId)),
    );
  }

  /** Server shutdown: every test play ends. */
  async endAll(reason: string): Promise<void> {
    for (const id of [...this.plays.keys()]) await this.end(id, reason);
  }
}
