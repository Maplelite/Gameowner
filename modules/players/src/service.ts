import type { Connection, MessageDef, ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { PaperdollApi } from '@mmorpg/module-paperdoll';
import { encodeLook } from '@mmorpg/module-paperdoll';
import {
  profileMessage,
  rosterMessage,
  styleMessage,
  type ProfileView,
  type RosterEntry,
  type StyleView,
} from './messages.js';
import type { PlayerSettings } from './settings.js';

/** Where a player stands and what is known of them. */
interface Here {
  characterId: number;
  entity: number;
  spaceId: string;
  mapId: number;
  name: string;
  level: number;
  /** The entry last sent, as JSON, to send only what changed. */
  facts: string;
  /** When this player came into the world (the creator hub's players list). */
  since: number;
}

/** A fact others add to a player: a string, or nothing. */
export type FactProvider = (characterId: number) => string | undefined;

/** Says whether `viewer` may look at `target` although they are not on one map (friends). */
export type ProfileCheck = (viewer: number, target: number) => boolean;

/** A worn label ring's look: a picture key from the asset library and a name colour. */
export interface TagStyle {
  frame?: string;
  color?: string;
}

/** Gives a badge id for a player (an honor rank), or nothing. */
export type BadgeProvider = (characterId: number) => string | undefined;

/** Gives a player's own tag style (a label ring worn), or nothing. */
export type TagStyleProvider = (characterId: number) => TagStyle | undefined;

const MAX_FACT = 64;
const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * Who is on which map (B7.6b): every player gets the list of the players on their map, with
 * the facts other modules add (a party, a guild), so name tags and the player menu can be
 * drawn; and a profile on request. The server decides what a profile holds and who may ask;
 * a client only asks. Memory only: what is shown is rebuilt as players arrive.
 */
export class PlayerService {
  private readonly here = new Map<number, Here>();
  /** Per character: whether others may see the worn gear (the player's own choice). */
  private readonly gear = new Map<number, boolean>();
  private readonly providers = new Map<string, FactProvider>();
  private readonly checks = new Map<string, ProfileCheck>();
  private readonly badges = new Map<string, BadgeProvider>();
  private readonly styles = new Map<string, TagStyleProvider>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => PlayerSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  // ---------------------------------------------------------------- extension points

  /** Other modules add a fact to every player (`party`, `guild`). Returns the undo. */
  addFact(key: string, provider: FactProvider): () => void {
    this.providers.set(key, provider);
    return () => void this.providers.delete(key);
  }

  /** Other modules add a way to be allowed to see a profile (friends). Returns the undo. */
  addProfileCheck(key: string, check: ProfileCheck): () => void {
    this.checks.set(key, check);
    return () => void this.checks.delete(key);
  }

  /** Other modules add a badge beside the name (honor ranks, B8.1b). Returns the undo. */
  addBadge(key: string, provider: BadgeProvider): () => void {
    this.badges.set(key, provider);
    return () => void this.badges.delete(key);
  }

  /** A module changes how a player's tag is framed and coloured (a label ring, B6.13). */
  addTagStyle(key: string, provider: TagStyleProvider): () => void {
    this.styles.set(key, provider);
    return () => void this.styles.delete(key);
  }

  // ---------------------------------------------------------------- who is where

  /** Players in the world with a body (tests, debugging). */
  get count(): number {
    return this.here.size;
  }

  /** Who is in the world now, with the map and since when (the creator hub's players list). */
  online(): { name: string; level: number; mapId: number; since: number }[] {
    return [...this.here.values()]
      .map(({ name, level, mapId, since }) => ({ name, level, mapId, since }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  mapOf(characterId: number): number | undefined {
    return this.here.get(characterId)?.mapId;
  }

  /** One at a time: arrivals, departures and reads never interleave. */
  private run(what: string, job: () => Promise<void> | void): void {
    this.chain = this.chain
      .then(job)
      .catch((err: unknown) => this.ctx.log.warn(`players: ${what} failed`, { err: String(err) }));
  }

  arrived(characterId: number, entity: number, spaceId: string, mapId: number): void {
    this.run('arrival', async () => {
      const old = this.here.get(characterId);
      let name = old?.name;
      let level = old?.level;
      if (name === undefined || level === undefined) {
        const c = await this.chars().service.get(characterId);
        if (!c) return;
        name = c.name;
        level = c.level;
      }
      const loaded = this.chars().stats.ifLoaded(characterId);
      if (loaded) level = loaded.block.getLevel();
      const me: Here = {
        characterId,
        entity,
        spaceId,
        mapId,
        name,
        level,
        facts: '',
        since: old?.since ?? Date.now(),
      };
      this.here.set(characterId, me);
      if (old && old.spaceId !== spaceId) this.tell(this.mates(old), { gone: [characterId] });
      this.sendFull(me);
      this.tell(this.mates(me, true), { set: [this.entryOf(me)] });
    });
  }

  left(characterId: number): void {
    this.run('departure', () => {
      const me = this.here.get(characterId);
      this.here.delete(characterId);
      this.gear.delete(characterId);
      if (me) this.tell(this.mates(me), { gone: [characterId] });
    });
  }

  levelled(characterId: number, level: number): void {
    this.run('level', () => {
      const me = this.here.get(characterId);
      if (!me || me.level === level) return;
      me.level = level;
      this.tell(this.mates(me, true), { set: [this.entryOf(me)] });
    });
  }

  renamed(characterId: number, name: string): void {
    this.run('rename', () => {
      const me = this.here.get(characterId);
      if (!me) return;
      me.name = name;
      this.tell(this.mates(me, true), { set: [this.entryOf(me)] });
    });
  }

  /** The player's choice: others may see the worn gear, or not. */
  setShareGear(characterId: number, on: boolean): void {
    this.gear.set(characterId, on);
  }

  shares(characterId: number): boolean {
    return this.gear.get(characterId) ?? this.settings().shareGear;
  }

  // ---------------------------------------------------------------- facts

  /** The facts every module added to a player now. */
  factsOf(characterId: number): { key: string; value: string }[] {
    const out: { key: string; value: string }[] = [];
    for (const [key, provider] of this.providers) {
      let value: string | undefined;
      try {
        value = provider(characterId);
      } catch (err) {
        this.ctx.log.warn('players: a fact failed', { key, err: String(err) });
      }
      if (value) out.push({ key, value: value.slice(0, MAX_FACT) });
    }
    return out;
  }

  /** Reads every fact again; the players whose facts changed are sent to their map. */
  refresh(): void {
    this.run('facts', () => {
      const changed = new Map<string, Here[]>();
      for (const me of this.here.values()) {
        const line = JSON.stringify(this.entryOf(me));
        if (line === me.facts) continue;
        me.facts = line;
        const list = changed.get(me.spaceId) ?? [];
        list.push(me);
        changed.set(me.spaceId, list);
      }
      for (const [spaceId, list] of changed) {
        const set = list.map((me) => this.entryOf(me));
        const to = [...this.here.values()].filter((p) => p.spaceId === spaceId);
        this.tell(to, { set });
      }
    });
  }

  // ---------------------------------------------------------------- the roster

  /** The players on the map of `me`, `me` left out unless `withMe`. */
  private mates(me: Here, withMe = false): Here[] {
    return [...this.here.values()].filter(
      (p) => p.spaceId === me.spaceId && (withMe || p.characterId !== me.characterId),
    );
  }

  private entryOf(me: Here): RosterEntry {
    const staff = this.staffOf(me.characterId);
    const ring = this.ringOf(me.characterId);
    const badges = this.badgesOf(me.characterId, staff?.badge);
    return {
      character: me.characterId,
      entity: me.entity,
      name: me.name,
      level: Math.min(65535, me.level),
      facts: this.factsOf(me.characterId),
      text: staff?.textColor ?? '',
      box: staff?.boxColor ?? '',
      frame: ring.frame ?? '',
      frameColor: ring.color && HEX.test(ring.color) ? ring.color : '',
      badges,
    };
  }

  /** The first staff row the player's account has a role for; others see its colours only. */
  private staffOf(characterId: number) {
    const roles = this.connection(characterId)?.session.roles;
    if (!roles || roles.length === 0) return undefined;
    return this.settings().staff.find((s) => roles.includes(s.role));
  }

  private ringOf(characterId: number): TagStyle {
    for (const provider of this.styles.values()) {
      try {
        const style = provider(characterId);
        if (style && (style.frame || style.color)) return style;
      } catch (err) {
        this.ctx.log.warn('players: a tag style failed', { err: String(err) });
      }
    }
    return {};
  }

  private badgesOf(characterId: number, staffBadge: string | undefined): string[] {
    const out: string[] = [];
    if (staffBadge) out.push(staffBadge);
    for (const provider of this.badges.values()) {
      try {
        const id = provider(characterId);
        if (id && !out.includes(id)) out.push(id.slice(0, 40));
      } catch (err) {
        this.ctx.log.warn('players: a badge failed', { err: String(err) });
      }
    }
    return out.slice(0, 4);
  }

  private sendFull(me: Here): void {
    this.connection(me.characterId)?.send(rosterMessage, {
      full: true,
      set: this.mates(me, true).map((p) => this.entryOf(p)),
      gone: [],
    });
    this.sendStyle(me.characterId);
  }

  private tell(to: readonly Here[], change: { set?: RosterEntry[]; gone?: number[] }): void {
    for (const p of to) {
      this.connection(p.characterId)?.send(rosterMessage, {
        full: false,
        set: change.set ?? [],
        gone: change.gone ?? [],
      });
    }
  }

  /** The game's name tag look, as the client draws it. */
  styleView(): StyleView {
    const { nameTags: n, badgesOn, badges } = this.settings();
    return {
      colors: {
        self: n.selfColor,
        other: n.otherColor,
        party: n.partyColor,
        friend: n.friendColor,
        guild: n.guildColor,
      },
      textSize: n.textSize,
      boxColor: n.boxColor,
      boxOpacity: n.boxOpacity,
      showLevel: n.showLevel,
      showGuild: n.showGuild,
      defaults: { mine: n.showMine, others: n.showOthers, monsters: n.showMonsters, badges: true },
      badgesOn,
      badges,
    };
  }

  private sendStyle(characterId: number): void {
    this.send(characterId, styleMessage, { json: JSON.stringify(this.styleView()) });
  }

  /** The settings changed: every player in the world gets the new look. */
  settingsChanged(): void {
    this.run('style', () => {
      for (const p of this.here.values()) this.sendStyle(p.characterId);
      // Staff colours may have changed too: send each map's entries again.
      for (const p of this.here.values()) p.facts = '';
      this.refresh();
    });
  }

  private connection(characterId: number): Connection | undefined {
    return this.ctx.connections
      .list()
      .find((c) => c.session.characterId === characterId && c.view !== null);
  }

  private send<T>(characterId: number, def: MessageDef<T>, payload: T): void {
    this.connection(characterId)?.send(def, payload);
  }

  // ---------------------------------------------------------------- profiles

  /** Whether `viewer` may look at `target`: the same map, themselves, or a friend (a check). */
  allowed(viewer: number, target: number): boolean {
    if (viewer === target) return true;
    const a = this.here.get(viewer);
    const b = this.here.get(target);
    if (a && b && a.spaceId === b.spaceId) return true;
    for (const check of this.checks.values()) if (check(viewer, target)) return true;
    return false;
  }

  /**
   * Answers a profile request. Only what is public: name, level, job, the facts, the look
   * and, if the player allows it, worn gear. Never an account, email, gold or bag.
   */
  profile(viewer: number, target: number): void {
    this.run('profile', async () => {
      const refuse = (messageKey: string) =>
        this.send(viewer, profileMessage, this.empty(target, messageKey));
      const them = this.here.get(target);
      if (!them) return refuse('players.error.gone');
      if (!this.allowed(viewer, target)) return refuse('players.error.too_far');
      const shared = viewer === target || this.shares(target);
      const classes = this.ctx.modules.api<ClassesApi>('classes');
      const job = this.chars().stats.ifLoaded(target)?.jobId;
      const jobName = (job !== undefined && classes?.service.job(job)?.name) || '';
      const look = this.ctx.modules.api<PaperdollApi>('paperdoll')?.look(target);
      const inventory = this.ctx.modules.api<InventoryApi>('inventory');
      const gear: ProfileView['gear'] = [];
      if (shared && inventory) {
        const worn = Object.entries(await inventory.worn(target));
        const views = new Map(
          inventory.itemViews(worn.map(([, item]) => item.itemId)).map((v) => [v.id, v]),
        );
        for (const [slot, item] of worn) {
          const view = views.get(item.itemId);
          gear.push({
            slot,
            item: item.itemId,
            name: view?.name ?? '',
            icon: view?.icon ?? '',
            part: view?.part ?? '',
            grade: item.grade,
            upgrades: Math.min(65535, item.upgrades),
          });
        }
      }
      this.send(viewer, profileMessage, {
        character: target,
        ok: true,
        messageKey: '',
        name: them.name,
        level: Math.min(65535, them.level),
        job: jobName,
        facts: this.factsOf(target),
        look: look ? encodeLook(look) : [],
        gearShared: shared,
        gear,
      });
    });
  }

  private empty(character: number, messageKey: string): ProfileView {
    return {
      character,
      ok: false,
      messageKey,
      name: '',
      level: 0,
      job: '',
      facts: [],
      look: [],
      gearShared: false,
      gear: [],
    };
  }
}
