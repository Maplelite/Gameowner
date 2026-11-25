import {
  type Connection,
  type EffectTransaction,
  type MessageDef,
  type ModuleContext,
} from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { maps } from '@mmorpg/module-core-world';
import { FriendFailure } from './errors.js';
import { noticeMessage, presenceMessage, stateMessage, type FriendsStateView } from './messages.js';
import type { FriendSettings } from './settings.js';

/** One side of a friendship: the group and note its owner gave. */
interface Link {
  group: string;
  note: string;
}

/** Where an online character is. */
interface Presence {
  mapId: number;
}

/** What a character looks like in a list, read once. */
interface Known {
  name: string;
  level: number;
  /** The character is deleted (it can be restored): it shows in no list. */
  deleted?: boolean;
}

/** What a hot reload hands over: who is in the world and the names read so far. */
export interface FriendsState {
  online: Map<number, Presence>;
  known: Map<number, Known>;
}

/** What other modules read of a friend. */
export interface FriendInfo {
  id: number;
  group: string;
  note: string;
}

type Row = Record<string, unknown>;

const num = (v: unknown): number => Number(v);

/** A string key's parameters as the wire wants them. */
const wire = (params: Record<string, string | number>) =>
  Object.entries(params).map(([key, value]) => ({ key, value: String(value) }));

/** One line of plain text: tabs, line breaks and runs of spaces become one space. */
const line = (text: string, max: number): string =>
  [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

/**
 * friends (design 2.14.3): the friend list with groups and notes, requests the other side
 * must accept, the block list, and who is in the world and where, told to friends only.
 * Everything is kept in memory after one read at start (a game has thousands of friendships,
 * not millions) and written at once, in one transaction per change. The block list is the
 * guard other modules ask (`characters.guards.check`). All changes run one after another, so
 * two accepts at once cannot pass the capacity.
 */
export class FriendService {
  /** Owner to friend to what the owner wrote. A friendship is in both owners' maps. */
  private links = new Map<number, Map<number, Link>>();
  /** Asker to the asked to when. */
  private out = new Map<number, Map<number, number>>();
  /** The asked to the askers. */
  private inn = new Map<number, Set<number>>();
  /** Blocker to the blocked. */
  private blocks = new Map<number, Set<number>>();
  /** Blocked to the blockers (the guard reads this). */
  private blockedBy = new Map<number, Set<number>>();
  private extra = new Map<number, number>();
  private online = new Map<number, Presence>();
  private known = new Map<number, Known>();
  private chain: Promise<unknown> = Promise.resolve();
  /** Asker and asked to when the request was taken back or turned down (the wait starts). */
  private reask = new Map<string, number>();
  /** The newest window each character was sent, so a late older one is dropped. */
  private sent = new Map<number, number>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => FriendSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  serialize(): FriendsState {
    return { online: this.online, known: this.known };
  }

  takeOver(state: FriendsState): void {
    this.online = state.online;
    this.known = state.known;
  }

  /** Runs `fn` after every change before it; a failed one does not stop the next. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  // ---------------------------------------------------------------- loading

  /** Reads every friendship, request, block and expansion. */
  async load(): Promise<void> {
    this.links.clear();
    this.out.clear();
    this.inn.clear();
    this.blocks.clear();
    this.blockedBy.clear();
    this.extra.clear();
    const db = this.ctx.db;
    for (const r of await db.query<Row>(
      'SELECT character_id, other_id, group_name, note FROM friends_links',
    )) {
      this.setLink(num(r.character_id), num(r.other_id), {
        group: String(r.group_name),
        note: String(r.note),
      });
    }
    for (const r of await db.query<Row>(
      'SELECT character_id, other_id, created_at FROM friends_requests',
    )) {
      this.setRequest(
        num(r.character_id),
        num(r.other_id),
        new Date(String(r.created_at)).getTime(),
      );
    }
    for (const r of await db.query<Row>('SELECT character_id, other_id FROM friends_blocks')) {
      this.setBlock(num(r.character_id), num(r.other_id));
    }
    for (const r of await db.query<Row>('SELECT character_id, extra FROM friends_extra')) {
      this.extra.set(num(r.character_id), num(r.extra));
    }
  }

  private setLink(a: number, b: number, link: Link): void {
    let m = this.links.get(a);
    if (!m) this.links.set(a, (m = new Map()));
    m.set(b, link);
  }

  private setRequest(from: number, to: number, at: number): void {
    let o = this.out.get(from);
    if (!o) this.out.set(from, (o = new Map()));
    o.set(to, at);
    let i = this.inn.get(to);
    if (!i) this.inn.set(to, (i = new Set()));
    i.add(from);
  }

  private dropRequest(from: number, to: number): boolean {
    const had = this.out.get(from)?.delete(to) ?? false;
    this.inn.get(to)?.delete(from);
    return had;
  }

  private setBlock(by: number, who: number): void {
    let b = this.blocks.get(by);
    if (!b) this.blocks.set(by, (b = new Set()));
    b.add(who);
    let r = this.blockedBy.get(who);
    if (!r) this.blockedBy.set(who, (r = new Set()));
    r.add(by);
  }

  /** Reads the names and levels of these characters once, for the lists. */
  private async learn(ids: Iterable<number>): Promise<void> {
    const need = [...new Set(ids)].filter((id) => !this.known.has(id));
    await Promise.all(
      need.map(async (id) => {
        const c = await this.chars().service.get(id);
        // A deleted character is remembered as such, so it is not read again and again.
        this.known.set(
          id,
          c ? { name: c.name, level: c.level } : { name: '', level: 1, deleted: true },
        );
      }),
    );
  }

  /** The string key of a map's name, when core-world is on and the map has one. */
  private mapName(mapId: number): string {
    if (mapId === 0 || !this.ctx.modules.api('core-world')) return '';
    return this.ctx.content.snapshot().get(maps, mapId)?.name ?? '';
  }

  private nameOf(id: number): string {
    return this.known.get(id)?.name ?? `#${id}`;
  }

  private levelOf(id: number): number {
    const loaded = this.chars().stats.ifLoaded(id);
    const k = this.known.get(id);
    if (loaded) {
      const level = loaded.block.getLevel();
      if (k) k.level = level;
      return level;
    }
    return k?.level ?? 1;
  }

  // ---------------------------------------------------------------- reading

  /** The places in a character's friend list: the base and what expansions added. */
  capacityOf(characterId: number): number {
    const s = this.settings();
    return s.maxFriends + Math.min(this.extra.get(characterId) ?? 0, s.maxExtraFriends);
  }

  /** The character's friends, with their groups and notes. */
  friendsOf(characterId: number): FriendInfo[] {
    return [...(this.links.get(characterId) ?? [])].map(([id, l]) => ({ id, ...l }));
  }

  areFriends(a: number, b: number): boolean {
    return this.links.get(a)?.has(b) ?? false;
  }

  /** Whether `by` has blocked `who`. */
  isBlocked(by: number, who: number): boolean {
    return this.blocks.get(by)?.has(who) ?? false;
  }

  /** The characters `by` has blocked. */
  blockedOf(by: number): number[] {
    return [...(this.blocks.get(by) ?? [])];
  }

  /**
   * The block guard other modules ask through `characters.guards.check` (design 2.14.3):
   * false when `to` blocked `from` and the setting says the block covers this kind.
   */
  allows = (from: number, to: number, kind: string): boolean => {
    if (!this.blockedBy.get(from)?.has(to)) return true;
    return (
      kind !== 'friend.request' && !(this.settings().blockKinds as readonly string[]).includes(kind)
    );
  };

  /**
   * Where a friend is, as `viewer` may see it: only friends are shown (design 2.14.3).
   * Undefined for anyone else.
   */
  presence(
    viewer: number,
    target: number,
  ): { online: boolean; mapId: number; mapName: string; level: number } | undefined {
    if (!this.areFriends(viewer, target)) return undefined;
    const here = this.online.get(target);
    return {
      online: here !== undefined,
      mapId: here?.mapId ?? 0,
      mapName: this.mapName(here?.mapId ?? 0),
      level: this.levelOf(target),
    };
  }

  /** Whether the character is in the world. */
  isOnline(characterId: number): boolean {
    return this.online.has(characterId);
  }

  /** The id of a character by its name (a player may be away), for commands. */
  async idByName(name: string): Promise<number | undefined> {
    return (await this.chars().service.findByName(name))?.id;
  }

  // ---------------------------------------------------------------- world events

  /** A character arrived in a map. */
  arrived(characterId: number, mapId: number): void {
    this.online.set(characterId, { mapId });
    this.tellFriends(characterId);
  }

  /** The character's client is in the world: its window gets the state at once. */
  entered(characterId: number): void {
    if (!this.online.has(characterId)) this.online.set(characterId, { mapId: 0 });
    this.sendState(characterId);
    this.tellFriends(characterId);
  }

  left(characterId: number): void {
    if (!this.online.delete(characterId)) return;
    this.tellFriends(characterId);
  }

  /** The character was deleted (it can come back): it leaves every window until restored. */
  deleted(characterId: number): void {
    const k = this.known.get(characterId);
    this.known.set(characterId, { name: k?.name ?? '', level: k?.level ?? 1, deleted: true });
    this.online.delete(characterId);
    for (const id of this.interested(characterId)) this.sendState(id);
  }

  /** The character is back: read again, and the windows show it. */
  restored(characterId: number): void {
    this.known.delete(characterId);
    for (const id of this.interested(characterId)) this.sendState(id);
  }

  /** The group other modules read (`characters.groups`, kind `friends`): chat's friends channel. */
  groupOf(characterId: number): { id: string; members: number[] } | undefined {
    const friends = [...(this.links.get(characterId)?.keys() ?? [])].filter(
      (id) => !this.known.get(id)?.deleted,
    );
    return friends.length === 0
      ? undefined
      : { id: String(characterId), members: [characterId, ...friends] };
  }

  leveled(characterId: number, level: number): void {
    const k = this.known.get(characterId);
    if (k) k.level = level;
    this.tellFriends(characterId);
  }

  renamed(characterId: number, name: string): void {
    const k = this.known.get(characterId);
    if (k) k.name = name;
    for (const id of this.interested(characterId)) this.sendState(id);
  }

  /** Everyone whose window shows this character: friends, askers, the asked and blockers. */
  private interested(characterId: number): Set<number> {
    const out = new Set<number>(this.links.get(characterId)?.keys());
    for (const id of this.out.get(characterId)?.keys() ?? []) out.add(id);
    for (const id of this.inn.get(characterId) ?? []) out.add(id);
    for (const id of this.blockedBy.get(characterId) ?? []) out.add(id);
    return out;
  }

  /** The character's presence goes to its friends in the world, and to no one else. */
  private tellFriends(characterId: number): void {
    const here = this.online.get(characterId);
    const payload = {
      id: characterId,
      online: here !== undefined,
      mapId: here?.mapId ?? 0,
      mapName: this.mapName(here?.mapId ?? 0),
      level: this.levelOf(characterId),
    };
    for (const friend of this.links.get(characterId)?.keys() ?? []) {
      if (this.online.has(friend)) this.sendTo(friend, presenceMessage, payload);
    }
  }

  /**
   * A purged character goes from every list and its rows are deleted (design 2.26.7); the
   * players who had it hear the new lists.
   */
  async purged(characterId: number): Promise<void> {
    await this.serial(async () => {
      const affected = this.interested(characterId);
      await this.ctx.db.transaction(async (tx) => {
        for (const table of ['friends_links', 'friends_requests', 'friends_blocks']) {
          await tx.query(`DELETE FROM ${table} WHERE character_id = $1 OR other_id = $1`, [
            characterId,
          ]);
        }
        await tx.query('DELETE FROM friends_extra WHERE character_id = $1', [characterId]);
      });
      this.forget(characterId);
      this.online.delete(characterId);
      this.known.delete(characterId);
      for (const id of affected) this.sendState(id);
    });
  }

  /** Takes a character out of the memory maps. */
  private forget(characterId: number): void {
    for (const friend of this.links.get(characterId)?.keys() ?? []) {
      this.links.get(friend)?.delete(characterId);
    }
    this.links.delete(characterId);
    for (const to of [...(this.out.get(characterId)?.keys() ?? [])]) {
      this.dropRequest(characterId, to);
    }
    for (const from of [...(this.inn.get(characterId) ?? [])]) this.dropRequest(from, characterId);
    this.out.delete(characterId);
    this.inn.delete(characterId);
    for (const who of this.blocks.get(characterId) ?? [])
      this.blockedBy.get(who)?.delete(characterId);
    for (const by of this.blockedBy.get(characterId) ?? [])
      this.blocks.get(by)?.delete(characterId);
    this.blocks.delete(characterId);
    this.blockedBy.delete(characterId);
    this.extra.delete(characterId);
  }

  // ---------------------------------------------------------------- actions

  /** The character a name points to, for an action by `me` (a test play's finds nobody). */
  private async target(me: number, name: string): Promise<{ id: number; name: string }> {
    const found = name.length > 64 ? undefined : await this.chars().service.findByName(name);
    if (!found || (await this.chars().service.isTest(me))) {
      throw new FriendFailure('not_found', { name });
    }
    this.known.set(found.id, { name: found.name, level: found.level });
    return { id: found.id, name: found.name };
  }

  /**
   * Asks a player, by name, to be a friend. If they asked first, you become friends. The
   * name and the names for the windows are read before the queue is entered, so the
   * database round trips of one player never hold up the others.
   */
  async request(from: number, name: string): Promise<void> {
    const to = await this.target(from, name.trim());
    await this.learn([from]);
    return this.serial(async () => {
      const params = { name: to.name };
      if (to.id === from) throw new FriendFailure('self');
      if (this.areFriends(from, to.id)) throw new FriendFailure('already_friends', params);
      if (this.isBlocked(from, to.id)) throw new FriendFailure('you_blocked', params);
      if (!this.chars().guards.check(from, to.id, 'friend.request')) {
        throw new FriendFailure('blocked', params);
      }
      if (this.out.get(from)?.has(to.id)) throw new FriendFailure('already_requested', params);
      if (this.inn.get(from)?.has(to.id)) {
        await this.befriend(from, to.id);
        return;
      }
      if (this.waitingToAsk(from, to.id)) throw new FriendFailure('ask_later', params);
      if (this.count(from) >= this.capacityOf(from)) throw new FriendFailure('you_full');
      if ((this.out.get(from)?.size ?? 0) >= this.settings().maxSentRequests) {
        throw new FriendFailure('too_many_sent');
      }
      if (this.count(to.id) >= this.capacityOf(to.id))
        throw new FriendFailure('their_full', params);
      if ((this.inn.get(to.id)?.size ?? 0) >= this.settings().maxRequests) {
        throw new FriendFailure('too_many_requests', params);
      }
      const now = Date.now();
      await this.ctx.db.query(
        'INSERT INTO friends_requests (character_id, other_id, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [from, to.id, new Date(now)],
      );
      this.setRequest(from, to.id, now);
      this.notice([from], 'friends.notice.sent', params);
      this.notice([to.id], 'friends.notice.asked', { name: this.nameOf(from) });
      this.sendState(from);
      this.sendState(to.id);
    });
  }

  /** Whether `from` must wait before it asks `to` again (it took a request back, or was refused). */
  private waitingToAsk(from: number, to: number): boolean {
    const key = `${from}:${to}`;
    const since = this.reask.get(key);
    if (since === undefined) return false;
    if (Date.now() < since + this.settings().reaskSeconds * 1000) return true;
    this.reask.delete(key);
    return false;
  }

  /** Starts the wait before `from` can ask `to` again (the setting says how long). */
  private holdAsking(from: number, to: number): void {
    this.reask.set(`${from}:${to}`, Date.now());
  }

  private count(characterId: number): number {
    return this.links.get(characterId)?.size ?? 0;
  }

  /** The asked accepts: the two become friends if both lists have room. */
  async accept(me: number, from: number): Promise<void> {
    await this.learn([me, from]);
    return this.serial(async () => {
      if (!this.inn.get(me)?.has(from)) throw new FriendFailure('no_request');
      await this.befriend(me, from);
    });
  }

  /** Makes two characters friends (checked again here), ending any request between them. */
  private async befriend(a: number, b: number): Promise<void> {
    if (this.count(a) >= this.capacityOf(a)) throw new FriendFailure('you_full');
    if (this.count(b) >= this.capacityOf(b)) {
      throw new FriendFailure('their_full', { name: this.nameOf(b) });
    }
    await this.ctx.db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO friends_links (character_id, other_id) VALUES ($1, $2), ($2, $1)
         ON CONFLICT DO NOTHING`,
        [a, b],
      );
      await tx.query(
        `DELETE FROM friends_requests
          WHERE (character_id = $1 AND other_id = $2) OR (character_id = $2 AND other_id = $1)`,
        [a, b],
      );
    });
    this.dropRequest(a, b);
    this.dropRequest(b, a);
    this.setLink(a, b, { group: '', note: '' });
    this.setLink(b, a, { group: '', note: '' });
    this.notice([a], 'friends.notice.joined', { name: this.nameOf(b) });
    this.notice([b], 'friends.notice.joined', { name: this.nameOf(a) });
    this.sendState(a);
    this.sendState(b);
  }

  /** The asked turns a request down; the asker hears so. */
  async refuse(me: number, from: number): Promise<void> {
    await this.learn([me]);
    return this.serial(async () => {
      if (!this.inn.get(me)?.has(from)) throw new FriendFailure('no_request');
      await this.deleteRequest(from, me);
      this.holdAsking(from, me);
      this.notice([from], 'friends.notice.refused', { name: this.nameOf(me) });
      this.sendState(me);
      this.sendState(from);
    });
  }

  /** The asker takes its request back. */
  cancel(me: number, to: number): Promise<void> {
    return this.serial(async () => {
      if (!this.out.get(me)?.has(to)) throw new FriendFailure('no_request');
      await this.deleteRequest(me, to);
      this.holdAsking(me, to);
      this.sendState(me);
      this.sendState(to);
    });
  }

  private async deleteRequest(from: number, to: number): Promise<void> {
    await this.ctx.db.query(
      'DELETE FROM friends_requests WHERE character_id = $1 AND other_id = $2',
      [from, to],
    );
    this.dropRequest(from, to);
  }

  /** Either side removes the friendship; the other side's list changes too. */
  async remove(me: number, friend: number): Promise<void> {
    await this.learn([me]);
    return this.serial(async () => {
      if (!this.areFriends(me, friend)) throw new FriendFailure('not_a_friend');
      await this.unlink(me, friend);
      this.notice([friend], 'friends.notice.removed', { name: this.nameOf(me) });
      this.sendState(me);
      this.sendState(friend);
    });
  }

  private async unlink(a: number, b: number): Promise<void> {
    await this.ctx.db.query(
      `DELETE FROM friends_links
        WHERE (character_id = $1 AND other_id = $2) OR (character_id = $2 AND other_id = $1)`,
      [a, b],
    );
    this.links.get(a)?.delete(b);
    this.links.get(b)?.delete(a);
  }

  /** Puts a friend in one of the player's own groups ('' is the default group). */
  setGroup(me: number, friend: number, group: string): Promise<void> {
    return this.serial(async () => {
      const link = this.links.get(me)?.get(friend);
      if (!link) throw new FriendFailure('not_a_friend');
      const s = this.settings();
      const name = line(group, s.groupNameLength);
      const used = new Set<string>();
      for (const [id, l] of this.links.get(me)!)
        if (id !== friend && l.group !== '') used.add(l.group);
      if (name !== '' && !used.has(name) && used.size >= s.maxGroups) {
        throw new FriendFailure('too_many_groups');
      }
      await this.ctx.db.query(
        'UPDATE friends_links SET group_name = $3 WHERE character_id = $1 AND other_id = $2',
        [me, friend, name],
      );
      link.group = name;
      this.sendState(me);
    });
  }

  /** Writes the player's own note on a friend. */
  setNote(me: number, friend: number, note: string): Promise<void> {
    return this.serial(async () => {
      const link = this.links.get(me)?.get(friend);
      if (!link) throw new FriendFailure('not_a_friend');
      const text = line(note, this.settings().noteLength);
      await this.ctx.db.query(
        'UPDATE friends_links SET note = $3 WHERE character_id = $1 AND other_id = $2',
        [me, friend, text],
      );
      link.note = text;
      this.sendState(me);
    });
  }

  /**
   * Blocks a player, by name. The friendship (if any) and the requests between the two end,
   * and from now on the guard refuses what the setting says the block covers.
   */
  async block(me: number, name: string): Promise<void> {
    const who = await this.target(me, name.trim());
    return this.serial(async () => {
      if (who.id === me) throw new FriendFailure('self');
      if (!this.isBlocked(me, who.id)) {
        if ((this.blocks.get(me)?.size ?? 0) >= this.settings().maxBlocked) {
          throw new FriendFailure('block_full');
        }
        await this.ctx.db.transaction(async (tx) => {
          await tx.query(
            'INSERT INTO friends_blocks (character_id, other_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [me, who.id],
          );
          await tx.query(
            `DELETE FROM friends_links
              WHERE (character_id = $1 AND other_id = $2) OR (character_id = $2 AND other_id = $1)`,
            [me, who.id],
          );
          await tx.query(
            `DELETE FROM friends_requests
              WHERE (character_id = $1 AND other_id = $2) OR (character_id = $2 AND other_id = $1)`,
            [me, who.id],
          );
        });
        this.setBlock(me, who.id);
        this.links.get(me)?.delete(who.id);
        this.links.get(who.id)?.delete(me);
        this.dropRequest(me, who.id);
        this.dropRequest(who.id, me);
      }
      this.notice([me], 'friends.notice.blocked', { name: who.name });
      this.sendState(me);
      this.sendState(who.id);
    });
  }

  async unblock(me: number, who: number): Promise<void> {
    await this.learn([who]);
    return this.serial(async () => {
      if (!this.isBlocked(me, who)) return;
      await this.ctx.db.query(
        'DELETE FROM friends_blocks WHERE character_id = $1 AND other_id = $2',
        [me, who],
      );
      this.blocks.get(me)?.delete(who);
      this.blockedBy.get(who)?.delete(me);
      this.notice([me], 'friends.notice.unblocked', { name: this.nameOf(who) });
      this.sendState(me);
    });
  }

  /**
   * Adds places to the character's friend list (the expansion item, design 2.14.3). The
   * total added never passes `maxExtraFriends`; a list that cannot grow any more refuses
   * (`list_at_max`) so an item is kept. Called from an item use, `joined` is the use's
   * transaction: the write joins it and the memory changes once it commits. Returns the
   * capacity now.
   */
  async expand(characterId: number, places: number, joined?: EffectTransaction): Promise<number> {
    if (!Number.isInteger(places) || places < 1) throw new FriendFailure('bad_amount');
    const { maxFriends, maxExtraFriends } = this.settings();
    if (maxExtraFriends < 1) throw new FriendFailure('list_at_max');
    // One statement, so two uses at once add up and never pass the cap.
    const rows = await (joined?.tx ?? this.ctx.db).query<Row>(
      `INSERT INTO friends_extra (character_id, extra) VALUES ($1, LEAST($2::integer, $3::integer))
       ON CONFLICT (character_id) DO UPDATE
         SET extra = LEAST(friends_extra.extra + $2::integer, $3::integer)
         WHERE friends_extra.extra < $3::integer
       RETURNING extra`,
      [characterId, Math.min(places, maxExtraFriends), maxExtraFriends],
    );
    if (rows.length === 0) throw new FriendFailure('list_at_max');
    const extra = num(rows[0]!.extra);
    const capacity = maxFriends + Math.min(extra, maxExtraFriends);
    const done = () => {
      this.extra.set(characterId, extra);
      this.notice([characterId], 'friends.notice.expanded', { capacity });
      this.sendState(characterId);
    };
    if (joined) joined.afterCommit(done);
    else done();
    return capacity;
  }

  /** Ends the requests older than `requestDays`; both sides' windows change. */
  async sweep(now = Date.now()): Promise<number> {
    const days = this.settings().requestDays;
    return this.serial(async () => {
      for (const [key, since] of this.reask) {
        if (now >= since + this.settings().reaskSeconds * 1000) this.reask.delete(key);
      }
      if (days === 0) return 0;
      const cutoff = now - days * 86_400_000;
      const old: [number, number][] = [];
      for (const [from, to] of this.out) {
        for (const [id, at] of to) if (at < cutoff) old.push([from, id]);
      }
      for (const [from, to] of old) {
        await this.deleteRequest(from, to);
        this.sendState(from);
        this.sendState(to);
      }
      return old.length;
    });
  }

  // ---------------------------------------------------------------- the window

  /** The whole window for one player. The names are read first, so it is never half empty. */
  async view(characterId: number): Promise<FriendsStateView> {
    const ids = (): number[] => [
      ...(this.links.get(characterId)?.keys() ?? []),
      ...(this.inn.get(characterId) ?? []),
      ...(this.out.get(characterId)?.keys() ?? []),
      ...(this.blocks.get(characterId) ?? []),
    ];
    await this.learn(ids());
    // The lists are read after the wait, so a window is never older than what was known when
    // it was made. A deleted character shows in none of them.
    const shown = (id: number) => !this.known.get(id)?.deleted;
    const person = (id: number) => ({ id, name: this.nameOf(id) });
    const s = this.settings();
    return {
      capacity: this.capacityOf(characterId),
      groupNameLength: s.groupNameLength,
      noteLength: s.noteLength,
      friends: [...(this.links.get(characterId) ?? [])]
        .filter(([id]) => shown(id))
        .map(([id, l]) => {
          const here = this.online.get(id);
          return {
            id,
            name: this.nameOf(id),
            level: this.levelOf(id),
            group: l.group,
            note: l.note,
            online: here !== undefined,
            mapId: here?.mapId ?? 0,
            mapName: this.mapName(here?.mapId ?? 0),
          };
        })
        .sort(byName),
      asked: [...(this.inn.get(characterId) ?? [])].filter(shown).map(person).sort(byName),
      sent: [...(this.out.get(characterId)?.keys() ?? [])].filter(shown).map(person).sort(byName),
      blocked: [...(this.blocks.get(characterId) ?? [])].filter(shown).map(person).sort(byName),
    };
  }

  /**
   * Sends a player its window, if it is in the world. Only the newest window made for a
   * player is sent: one that was slower to build than a later one is dropped.
   */
  sendState(characterId: number): void {
    if (!this.connection(characterId)) return;
    const n = (this.sent.get(characterId) ?? 0) + 1;
    this.sent.set(characterId, n);
    void this.view(characterId)
      .then((state) => {
        if (this.sent.get(characterId) !== n) return;
        this.sent.delete(characterId);
        this.sendTo(characterId, stateMessage, state);
      })
      .catch((err: unknown) =>
        this.ctx.log.warn('friends: sending the window failed', { err: String(err) }),
      );
  }

  /** Every window in the world is sent again (a setting changed: places, limits). */
  refreshWindows(): void {
    for (const id of this.online.keys()) this.sendState(id);
  }

  /** News for some characters: a string key and its parameters. */
  notice(
    to: readonly number[],
    messageKey: string,
    params: Record<string, string | number>,
    refused = false,
  ): void {
    for (const id of to) {
      this.sendTo(id, noticeMessage, { messageKey, refused, params: wire(params) });
    }
  }

  /** Runs a player's action and tells the player why it was refused. */
  async handle(characterId: number, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof FriendFailure) {
        this.notice([characterId], err.key, err.params, true);
        return;
      }
      this.ctx.log.error('a friends action failed', { characterId, err: String(err) });
      this.notice([characterId], 'friends.error.failed', {}, true);
    }
  }

  private connection(characterId: number): Connection | undefined {
    return this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
  }

  private sendTo<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    this.connection(characterId)?.send(def, payload);
  }
}
