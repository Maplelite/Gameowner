import { randomBytes } from 'node:crypto';
import { standardEvents, type Connection, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { enteredWorld, enterRefused, mapEntered } from './messages.js';
import { settingsSchema, type SessionSettings } from './settings.js';
import type { RefuseReason } from './strings.js';
import { TestPlays } from './test-play.js';

/** A character in the world, connected or lingering after a disconnect. */
interface Presence {
  characterId: number;
  accountId: number;
  entity: EntityId;
  connectionId: string | null;
  token: string;
  /**
   * The token the client came back with, still good until it comes back with the new one:
   * the reply that carries the new one may never have reached it (a link that died again).
   */
  previous?: string;
  /** Set while a disconnected character stays in the world (combat logout). */
  lingering?: ReturnType<typeof setTimeout>;
  /** The server ended the session (idle): its token resumes nothing. */
  ended?: boolean;
  /** The test play a test character plays in (B4.8b). */
  testPlay?: string;
}

interface Token {
  characterId: number;
  accountId: number;
  /** Infinity while the client is connected; the grace window from the drop after that. */
  expiresAt: number;
  /** The last input before the character left: idle time goes on across a rejoin. */
  lastInputAt?: number;
}

/**
 * Entering and leaving the world (design 2.26.2, Review D28): claims the character's
 * session, places it on its map with a mover, and on the way out saves and releases it.
 * A second login ends the first after it saves; a dropped client resumes with its token
 * within the grace window; a character that fought recently stays in the world for the
 * combat logout time; idle players are disconnected. One character plays per device.
 */
export class SessionService {
  private readonly byCharacter = new Map<number, Presence>();
  private readonly byConnection = new Map<string, number>();
  private readonly tokens = new Map<string, Token>();
  /** Devices with an entry under way: one at a time, so two cannot both pass the device rule. */
  private readonly entering = new Set<string>();
  private current: SessionSettings = settingsSchema.parse({});
  /** Test plays of unpublished changes in private copies of the world (B4.8b). */
  readonly testPlays: TestPlays;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly now: () => number = Date.now,
  ) {
    this.testPlays = new TestPlays(ctx, (ids) => this.evict(ids), now);
  }

  /**
   * Test characters leave the world as their test play ends; their tokens resume nothing.
   * One whose leave fails is closed all the same, and the others still leave.
   */
  private async evict(characterIds: number[]): Promise<void> {
    const ids = new Set(characterIds);
    for (const [key, t] of this.tokens) if (ids.has(t.characterId)) this.tokens.delete(key);
    for (const id of ids) {
      const p = this.byCharacter.get(id);
      if (!p) continue;
      const conn = p.connectionId ? this.ctx.connections.get(p.connectionId) : undefined;
      try {
        await this.leave(p, 'test_play_ended');
      } catch (err) {
        this.ctx.log.error('a test character did not leave cleanly', {
          characterId: id,
          err: String(err),
        });
      }
      conn?.close('test_play_ended', 'sessions.test_play_ended');
    }
  }

  private settings(): SessionSettings {
    return this.current;
  }

  /** Reads the settings again (on start, every minute, and in tests). */
  async loadSettings(): Promise<SessionSettings> {
    this.current = await this.ctx.settings.get(settingsSchema);
    return this.current;
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  private movement(): MovementApi {
    return this.ctx.modules.api<MovementApi>('movement')!;
  }

  /** The character a connection plays, if any. */
  characterOf(connectionId: string): number | undefined {
    return this.byConnection.get(connectionId);
  }

  presence(characterId: number): { entity: EntityId; connected: boolean } | undefined {
    const p = this.byCharacter.get(characterId);
    return p && { entity: p.entity, connected: p.connectionId !== null };
  }

  /**
   * A character's stats changed (a buff, a passive, gear): its walking speed follows its
   * move speed stat, as at spawn.
   */
  statsChanged(characterId: number): void {
    const p = this.byCharacter.get(characterId);
    if (!p || !this.movement().mover(p.entity)) return;
    let speed = 0;
    try {
      speed = this.chars().stats.value(characterId, 'move_speed');
    } catch {
      return;
    }
    if (speed > 0) this.movement().setSpeed(p.entity, speed);
  }

  /**
   * Tells a character's client it arrived on another map (portals, warps), with the hash of
   * what draws the map, so a client that has it on the device loads nothing (B3.10b).
   */
  arrived(characterId: number, mapId: number): void {
    const p = this.byCharacter.get(characterId);
    const conn = p?.connectionId ? this.ctx.connections.get(p.connectionId) : undefined;
    const at = p && this.world().position(p.entity);
    const space = p && this.world().spaceOf(p.entity);
    if (conn && at && space) {
      conn.send(mapEntered, { mapId, x: at.x, y: at.y, mapHash: this.world().mapHash(space.id) });
    }
  }

  private refuse(conn: Connection, reason: RefuseReason): void {
    conn.send(enterRefused, { reason, messageKey: `sessions.${reason}` });
  }

  /**
   * The player picked a character. Entries from one device run one at a time: a second
   * that comes while the first is under way (two tabs at once) is refused, and the player
   * tries again; otherwise both could pass the one-per-device rule before either is in.
   */
  async enter(conn: Connection, characterId: number, token?: string): Promise<boolean> {
    const device = conn.session.deviceId;
    if (!device) return this.enterNow(conn, characterId, token);
    if (this.entering.has(device)) return this.fail(conn, 'device_busy');
    this.entering.add(device);
    try {
      return await this.enterNow(conn, characterId, token);
    } finally {
      this.entering.delete(device);
    }
  }

  /** `token` is the resume token a returning client came back with. */
  private async enterNow(conn: Connection, characterId: number, token?: string): Promise<boolean> {
    const accountId = conn.session.accountId;
    if (accountId === null) return this.fail(conn, 'not_signed_in');
    if (this.byConnection.has(conn.id)) return this.fail(conn, 'already_in_world');
    let owner: number;
    try {
      owner = (await this.chars().stats.state(characterId)).accountId;
    } catch {
      return this.fail(conn, 'not_found');
    }
    if (owner !== accountId) return this.fail(conn, 'not_found');

    const existing = this.byCharacter.get(characterId);
    const own = token !== undefined && (token === existing?.token || token === existing?.previous);
    if (existing?.connectionId && own) {
      // The same client on a new connection (B3.10b): its old one dropped (a phone lost its
      // signal) and the server has not heard yet. It takes over in place, as after a drop.
      const old = existing.connectionId;
      this.byConnection.delete(old);
      this.movement().detach(old);
      existing.connectionId = null;
      this.ctx.connections.get(old)?.close('replaced', 'sessions.replaced');
    }
    if (existing?.connectionId) {
      // A login on a second device ends the first session after it saves.
      const old = this.ctx.connections.get(existing.connectionId);
      await this.leave(existing, 'logged_in_elsewhere');
      old?.close('logged_in_elsewhere', 'sessions.logged_in_elsewhere');
    } else if (existing) {
      // Still in the world after a disconnect (combat logout): take it over as it is.
      if (existing.lingering) clearTimeout(existing.lingering);
      existing.lingering = undefined;
      this.endOthersOnDevice(conn, characterId);
      this.bind(conn, existing, token);
      // Modules send the new client what they sent on entering (hotbar, music).
      this.ctx.events.emit(standardEvents.characterEnteredWorld, {
        characterId,
        connectionId: conn.id,
        resumed: true,
      });
      return true;
    }

    // A test character plays only in its test play's copy (B4.8b); one whose test play is
    // gone (a restart) or ending enters nowhere.
    const play = this.testPlays.of(characterId);
    if (play ? !this.testPlays.isOpen(play) : await this.chars().service.isTest(characterId)) {
      return this.ended(conn, characterId, false);
    }
    const claim = await this.ctx.sessions.claim(characterId);
    if (!claim.ok) return this.fail(conn, 'already_online');
    const loc = await this.chars().service.location(characterId);
    if (play && !this.testPlays.isOpen(play)) return this.ended(conn, characterId, true);
    let spaceId: string;
    let at: { x: number; y: number };
    try {
      // A character saved inside a dungeon copy goes back into it, or out to the exit
      // when the copy is gone (B7.2); a test play has no such routes.
      const routed = play
        ? undefined
        : await this.world().routeEntry(characterId, loc!.mapId, { x: loc!.x, y: loc!.y });
      if (routed && !routed.ok) throw new Error(routed.reason);
      const space = routed
        ? this.world().instance(routed.spaceId)!.space
        : play
          ? this.world().copyField(play.id, loc!.mapId)
          : this.world().field(loc!.mapId);
      const map = this.world().instance(space.id)!.map;
      spaceId = space.id;
      at =
        routed?.x !== undefined && routed.y !== undefined
          ? { x: routed.x, y: routed.y }
          : !routed && (loc!.x || loc!.y)
            ? { x: loc!.x, y: loc!.y }
            : { x: map.spawn_x, y: map.spawn_y };
    } catch {
      await this.ctx.sessions.release(characterId);
      return this.fail(conn, 'no_map');
    }
    // Loaded again: a second-device login unloaded it while saving the first session.
    await this.chars().stats.load(characterId);
    // Its test play ended meanwhile, and its copy with it. From here on nothing waits, so
    // an end that starts later finds this character in the world and takes it out.
    if (play && !this.testPlays.isOpen(play)) return this.ended(conn, characterId, true);
    // The entry is certain now; only now does it end another character on the device.
    this.endOthersOnDevice(conn, characterId);
    const entity = this.world().spawn(spaceId, at, characterId);
    const speed = this.chars().stats.value(characterId, 'move_speed');
    // Back with a token after leaving: the idle timeout counts from the last input still.
    const lastInputAt = token === undefined ? undefined : this.tokens.get(token)?.lastInputAt;
    this.movement().makeMover(entity, { ...(speed > 0 ? { speed } : {}), lastInputAt });
    const presence: Presence = {
      characterId,
      accountId,
      entity,
      connectionId: null,
      token: '',
      ...(play && { testPlay: play.id }),
    };
    this.byCharacter.set(characterId, presence);
    this.bind(conn, presence, token);
    this.ctx.log.info('character entered the world', { characterId, accountId });
    this.ctx.events.emit(standardEvents.characterEnteredWorld, {
      characterId,
      connectionId: conn.id,
    });
    return true;
  }

  /**
   * One character in play per device (owner, 30 October: several accounts, one at a time).
   * Another character entering from the same device, of any account, ends the first, once
   * that entry is certain (a refused one ends nothing). The first then leaves as any
   * dropped client does, combat logout included, so switching does not dodge a fight.
   * Without a device id (no accounts module, an old session) there is no rule.
   */
  private endOthersOnDevice(conn: Connection, characterId: number): void {
    const device = conn.session.deviceId;
    // A test play (B4.8b) is not play in the live world: it ends nothing, and nothing ends it.
    if (!device || this.testPlays.of(characterId)) return;
    for (const p of this.byCharacter.values()) {
      if (p.characterId === characterId || !p.connectionId || p.connectionId === conn.id) continue;
      if (p.testPlay) continue;
      const other = this.ctx.connections.get(p.connectionId);
      if (other?.session.deviceId !== device) continue;
      this.ctx.log.info('another character started playing on the same device', {
        characterId: p.characterId,
        next: characterId,
      });
      other.close('one_per_device', 'sessions.one_per_device');
    }
  }

  /**
   * A test character whose test play is gone or ending (B4.8b) enters nowhere: what the
   * entry loaded and claimed for it goes too, as it is about to be removed.
   */
  private async ended(conn: Connection, characterId: number, claimed: boolean): Promise<false> {
    await this.chars().stats.unload(characterId);
    if (claimed) await this.ctx.sessions.release(characterId);
    return this.fail(conn, 'not_found');
  }

  private fail(conn: Connection, reason: RefuseReason): false {
    this.refuse(conn, reason);
    return false;
  }

  /**
   * Connects a presence to a connection and gives the client a fresh resume token. The token
   * it came back with (`resumedWith`) stays good until the client comes back with the new
   * one, in case the new one never reached it; every other token of the character is spent,
   * those of an earlier stay in the world included.
   */
  private bind(conn: Connection, p: Presence, resumedWith?: string): void {
    for (const [key, t] of this.tokens) {
      if (t.characterId === p.characterId && key !== resumedWith) this.tokens.delete(key);
    }
    const kept = resumedWith === undefined ? undefined : this.tokens.get(resumedWith);
    if (kept) kept.expiresAt = Infinity;
    p.previous = kept ? resumedWith : undefined;
    p.token = randomBytes(18).toString('base64url');
    this.tokens.set(p.token, {
      characterId: p.characterId,
      accountId: p.accountId,
      expiresAt: Infinity,
    });
    // Played again: a session the server ended (idle) is a new one now.
    p.ended = false;
    p.connectionId = conn.id;
    this.testPlays.entered(p.characterId);
    this.byConnection.set(conn.id, p.characterId);
    conn.session.characterId = p.characterId;
    this.movement().attach(conn, p.entity);
    const space = this.world().spaceOf(p.entity)!;
    conn.view = { spaceId: space.id, entity: p.entity };
    const at = this.world().position(p.entity)!;
    conn.send(enteredWorld, {
      characterId: p.characterId,
      entity: p.entity,
      mapId: this.world().instance(space.id)!.mapId,
      x: at.x,
      y: at.y,
      mapHash: this.world().mapHash(space.id),
      resumeToken: p.token,
      resumeMs: Math.round(this.settings().reconnectGraceSeconds * 1000),
    });
  }

  /**
   * A dropped client comes back with its token within the grace window. A refusal that
   * passes (`device_busy`, `already_online`) leaves the token as it was, to try again; once
   * back in, the client has a new token, and this one is spent when it uses that.
   */
  async resume(conn: Connection, token: string): Promise<boolean> {
    const t = this.tokens.get(token);
    if (!t || t.expiresAt < this.now() || t.accountId !== conn.session.accountId) {
      return this.fail(conn, 'bad_token');
    }
    // Closed for idling, and the close not heard yet: no way back for it either.
    if (this.byCharacter.get(t.characterId)?.ended) return this.fail(conn, 'bad_token');
    return this.enter(conn, t.characterId, token);
  }

  /** The presence's tokens: the current one, and the one it came back with, if any. */
  private tokensOf(p: Presence): string[] {
    return p.previous ? [p.token, p.previous] : [p.token];
  }

  /**
   * The connection closed. A character that fought within the combat logout time stays in
   * the world that long (the `combat.in-combat` condition; without combat, never); others
   * save and leave at once. Either way the token resumes within the grace window.
   * `silentMs` is how long the client had sent nothing: after a lost signal the character
   * already stood still that long, and that counts toward the combat logout time (owner,
   * phone-interruptions: "it stands still for 10 seconds and can die, then leaves").
   */
  async disconnected(connectionId: string, silentMs = 0): Promise<void> {
    const characterId = this.byConnection.get(connectionId);
    if (characterId === undefined) return;
    this.byConnection.delete(connectionId);
    this.movement().detach(connectionId);
    const p = this.byCharacter.get(characterId);
    if (!p || p.connectionId !== connectionId) return;
    p.connectionId = null;
    // The grace window runs from the drop (owner, phone-interruptions: "It can come back in
    // place within 30 seconds"), lingering or not. A session the server ended has none.
    for (const key of this.tokensOf(p)) {
      const token = this.tokens.get(key);
      if (p.ended) this.tokens.delete(key);
      else if (token) token.expiresAt = this.now() + this.settings().reconnectGraceSeconds * 1000;
    }
    const inCombat =
      this.ctx.conditions.has('combat.in-combat') &&
      this.ctx.conditions.evaluate({ condition: 'combat.in-combat' }, p.entity, {
        data: { characterId },
      });
    const wait = this.settings().combatLogoutSeconds * 1000;
    if (inCombat && wait > 0) {
      const left = wait - silentMs;
      if (left <= 0) return this.leave(p, 'combat_logout');
      p.lingering = setTimeout(() => {
        p.lingering = undefined;
        void this.leave(p, 'combat_logout');
      }, left);
      return;
    }
    await this.leave(p, 'disconnect');
  }

  /** Saves the character, takes it off its map and releases its session. */
  async leave(p: Presence, reason: string): Promise<void> {
    if (this.byCharacter.get(p.characterId) !== p) return;
    this.byCharacter.delete(p.characterId);
    if (p.lingering) clearTimeout(p.lingering);
    if (p.connectionId) {
      this.byConnection.delete(p.connectionId);
      this.movement().detach(p.connectionId);
    }
    const world = this.world();
    const space = world.spaceOf(p.entity);
    const at = world.position(p.entity);
    const lastInputAt = this.movement().mover(p.entity)?.lastInputAt;
    try {
      if (space && at) {
        await this.chars().service.saveLocation(p.characterId, {
          mapId: world.instance(space.id)!.mapId,
          x: at.x,
          y: at.y,
        });
      }
      await this.chars().stats.unload(p.characterId);
    } catch (err) {
      this.ctx.log.error('saving a character on leave failed', {
        characterId: p.characterId,
        err: String(err),
      });
    }
    world.remove(p.entity);
    await this.ctx.sessions.release(p.characterId);
    // Still connected (shutdown): the window starts now. Played on elsewhere: none.
    for (const key of this.tokensOf(p)) {
      const token = this.tokens.get(key);
      if (reason === 'logged_in_elsewhere') this.tokens.delete(key);
      else if (token) {
        token.lastInputAt = lastInputAt;
        if (token.expiresAt === Infinity) {
          token.expiresAt = this.now() + this.settings().reconnectGraceSeconds * 1000;
        }
      }
    }
    this.testPlays.left(p.characterId, (id) => this.byCharacter.has(id));
    this.ctx.log.info('character left the world', { characterId: p.characterId, reason });
    this.ctx.events.emit(standardEvents.characterLeftWorld, {
      characterId: p.characterId,
      reason,
    });
  }

  /** Disconnects players with no input for the idle timeout. */
  checkIdle(): void {
    const limit = this.settings().idleTimeoutMinutes * 60_000;
    const now = this.now();
    for (const p of this.byCharacter.values()) {
      if (!p.connectionId) continue;
      const mover = this.movement().mover(p.entity);
      if (mover && now - mover.lastInputAt > limit) {
        // Not to be resumed: a client that came back on its own would never be idle.
        p.ended = true;
        this.ctx.connections.get(p.connectionId)?.close('idle', 'sessions.idle');
      }
    }
    for (const [token, t] of this.tokens) if (t.expiresAt < now) this.tokens.delete(token);
  }

  /** Server shutdown (design 2.26.3): every character saves and leaves; test plays end. */
  async leaveAll(reason: string): Promise<void> {
    for (const p of [...this.byCharacter.values()]) await this.leave(p, reason);
    await this.testPlays.endAll(reason);
  }
}
