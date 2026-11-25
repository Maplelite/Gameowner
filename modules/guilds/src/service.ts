import { createHash } from 'node:crypto';
import {
  standardEvents,
  type Connection,
  type MessageDef,
  type ModuleContext,
  type Queryable,
} from '@mmorpg/sdk';
import { CharacterFailure, checkName, type CharactersApi } from '@mmorpg/module-characters';
import type { ChatApi } from '@mmorpg/module-chat';
import type { FactionsApi } from '@mmorpg/module-factions';
import { GuildFailure, type GuildError } from './errors.js';
import {
  centerMessage,
  inviteGoneMessage,
  invitedMessage,
  noticeMessage,
  stateMessage,
  type GuildMemberView,
  type GuildStateView,
} from './messages.js';
import { guildSkills, skillCost, type GuildSkillDef } from './content.js';
import { defaultRights, may, slotPrice, type Right } from './rights.js';
import type { GuildSettings } from './settings.js';

/** The rank of a guild's master, and of a member who joins. */
export const MASTER = 1;
export const JOINER = 5;

/** A member as the server keeps it. */
interface Member {
  rank: number;
  joinedAt: number;
}

interface Guild {
  id: number;
  name: string;
  slots: number;
  members: Map<number, Member>;
  notice: string;
  /** Ranks 1 to 5; '' keeps the game's name. */
  rankNames: string[];
  /** Ranks 1 to 5; null keeps the game's defaults. */
  rights: number[] | null;
  /** b77h: the symbol's hash and when it changed (none: no symbol); GMs' block. */
  symbol: { hash: string; at: number; version: number } | null;
  symbolBlocked: boolean;
  /** b77f, b77g: guild points, and each bought skill's level by key. */
  points: number;
  skills: Map<string, number>;
}

interface Invite {
  id: number;
  guildId: number;
  from: number;
  to: number;
  expiresAt: number;
}

/** A character's name, level and job, read once and kept current. */
interface Known {
  name: string;
  level: number;
  job: number;
}

/** A guild as other modules read it. */
export interface GuildInfo {
  id: number;
  name: string;
  slots: number;
  members: { id: number; rank: number }[];
}

/** A character's guild: the guild and the character's rank in it. */
export type MemberInfo = GuildInfo & { rank: number };

/** What a hot reload hands over. */
export interface GuildsState {
  online: Set<number>;
  invites: Map<number, Invite>;
  nextInvite: number;
  known: Map<number, Known>;
}

type Row = Record<string, unknown>;
const num = (v: unknown): number => Number(v);
/** A string key's parameters as the wire wants them. */
const wire = (params: Record<string, string | number>) =>
  Object.entries(params).map(([key, value]) => ({ key, value: String(value) }));
/** A guild name: trimmed and NFKC-normalised. */
const tidy = (name: string) => name.trim().normalize('NFKC');
/** Letters and digits, one space between words. */
/** A symbol: 16 by 16 pixels of RGBA. */
export const SYMBOL_BYTES = 16 * 16 * 4;

/**
 * A symbol's pixels from base64, or null when they are not 16x16 RGBA with each pixel fully
 * clear (all four bytes 0) or fully drawn (alpha 255): one picture, one hash.
 */
export function readSymbol(base64: string): Buffer | null {
  if (base64.length > 2000 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(base64)) return null;
  const px = Buffer.from(base64, 'base64');
  if (px.length !== SYMBOL_BYTES) return null;
  for (let i = 0; i < SYMBOL_BYTES; i += 4) {
    const a = px[i + 3]!;
    if (a === 255) continue;
    if (a !== 0 || px[i] !== 0 || px[i + 1] !== 0 || px[i + 2] !== 0) return null;
  }
  return px;
}

export const symbolHash = (px: Buffer): string =>
  createHash('sha256').update(px).digest('hex').slice(0, 16);

const GUILD_NAME = /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/u;
/** Line breaks and other control letters (the notice is one line). */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]+/gu;

/**
 * guilds (design 2.14.5, 16): every guild and member is read at start into memory; every
 * change runs one after another and is one transaction, written at once. Invites are kept in
 * memory only (a restart ends them).
 */
export class GuildService {
  private guilds = new Map<number, Guild>();
  private readonly byCharacter = new Map<number, Guild>();
  /** Characters with the Guild Center open (owner, 18 November). */
  private readonly centers = new Set<number>();
  /** Applications waiting, by guild: who and their note. */
  private readonly applications = new Map<number, { id: number; note: string }[]>();
  private online = new Set<number>();
  private invites = new Map<number, Invite>();
  private nextInvite = 1;
  private known = new Map<number, Known>();
  /** Guilds whose state is sent again on the next flush (a level or presence changed). */
  private readonly marked = new Set<number>();
  private chain: Promise<unknown> = Promise.resolve();
  /** Each symbol's pixels by hash (base64), for clients that ask. */
  private readonly symbols = new Map<string, string>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => GuildSettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private chat(): ChatApi | undefined {
    return this.ctx.modules.api<ChatApi>('chat');
  }

  serialize(): GuildsState {
    return {
      online: this.online,
      invites: this.invites,
      nextInvite: this.nextInvite,
      known: this.known,
    };
  }

  takeOver(state: GuildsState): void {
    this.online = state.online;
    this.invites = state.invites;
    this.nextInvite = state.nextInvite;
    this.known = state.known;
  }

  /** Runs `fn` after every change before it; a failed one does not stop the next. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  // ---------------------------------------------------------------- loading

  /** Reads every guild of this world and its members. */
  async load(): Promise<void> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT d.id, d.name, d.slots, d.notice, d.rank_names, d.rights, d.symbol_blocked, d.points,
              y.hash, y.pixels, y.version, y.at AS symbol_at, m.character_id, m.rank, m.joined_at
         FROM guilds_defs d JOIN guilds_members m ON m.guild_id = d.id
         LEFT JOIN guilds_symbols y ON y.guild_id = d.id
        WHERE d.game_id = $1
        ORDER BY d.id, m.rank, m.joined_at`,
      [this.ctx.gameId],
    );
    this.guilds.clear();
    this.byCharacter.clear();
    this.fill(rows);
    await this.readSkills();
    for (const id of this.byCharacter.keys()) await this.learn(id);
    await this.readApplications();
  }

  private async readApplications(): Promise<void> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT a.character_id, a.guild_id, a.note FROM guilds_applications a
         JOIN guilds_defs d ON d.id = a.guild_id WHERE d.game_id = $1 ORDER BY a.at`,
      [this.ctx.gameId],
    );
    this.applications.clear();
    for (const r of rows) {
      const g = num(r.guild_id);
      const list = this.applications.get(g) ?? [];
      list.push({ id: num(r.character_id), note: String(r.note) });
      this.applications.set(g, list);
      await this.learn(num(r.character_id));
    }
  }

  // ---------------------------------------------------------------- the Guild Center

  /** The side of a character (factions), or null. */
  private sideOf(characterId: number): number | null {
    return this.ctx.modules.api<FactionsApi>('factions')?.sideOf(characterId) ?? null;
  }

  /** The player chose a Guild Center's button: the guilds of its side. */
  async openCenter(me: number): Promise<void> {
    this.on();
    this.centers.add(me);
    await this.learn(me);
    await this.sendCenter(me);
  }

  closeCenter(me: number): void {
    if (!this.centers.delete(me)) return;
    this.sendTo(me, centerMessage, { open: false, guilds: [] });
  }

  private async sendCenter(me: number): Promise<void> {
    const side = this.sideOf(me);
    const applied = new Set(
      [...this.applications].filter(([, l]) => l.some((a) => a.id === me)).map(([g]) => g),
    );
    const guilds = [...this.guilds.values()]
      .filter((g) => {
        const master = this.masterOf(g);
        return (master === undefined ? null : this.sideOf(master)) === side;
      })
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
      .slice(0, 200)
      .map((g) => ({
        id: g.id,
        name: g.name,
        members: g.members.size,
        slots: g.slots,
        points: Math.min(4_294_967_295, g.points),
        notice: g.notice,
        symbol: this.settings().symbols ? (g.symbol?.hash ?? '') : '',
        master: this.nameOf(this.masterOf(g) ?? 0),
        applied: applied.has(g.id),
      }));
    this.sendTo(me, centerMessage, { open: true, guilds });
  }

  /** Applies to a guild of this player's side, at a Guild Center. */
  apply(me: number, guildId: number, rawNote: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const s = this.settings();
      if (s.atCenter && !this.centers.has(me)) throw new GuildFailure('center');
      if (await this.chars().service.isTest(me)) throw new GuildFailure('test_play');
      await this.learn(me);
      if (this.byCharacter.has(me)) throw new GuildFailure('in_guild', { name: this.nameOf(me) });
      const guild = this.guilds.get(guildId);
      if (!guild) throw new GuildFailure('not_found', { name: String(guildId) });
      const master = this.masterOf(guild) ?? me;
      this.allowed(guild, master, me, { name: this.nameOf(me) });
      if (guild.members.size >= guild.slots) throw new GuildFailure('full');
      const mine = [...this.applications.values()].filter((l) => l.some((a) => a.id === me));
      if (mine.length >= s.maxApplications) {
        throw new GuildFailure('too_many_applications', { max: s.maxApplications });
      }
      const list = this.applications.get(guildId) ?? [];
      if (list.some((a) => a.id === me)) throw new GuildFailure('applied', { guild: guild.name });
      const note = tidy(rawNote).slice(0, 120);
      await this.ctx.db.query(
        'INSERT INTO guilds_applications (character_id, guild_id, note) VALUES ($1, $2, $3)',
        [me, guildId, note],
      );
      list.push({ id: me, note });
      this.applications.set(guildId, list);
      this.news([me], 'guilds.notice.you_applied', { guild: guild.name });
      const officers = [...guild.members.keys()].filter((id) => this.may(guild, id, 'invite'));
      this.news(officers, 'guilds.notice.applied', { name: this.nameOf(me) });
      this.push(guild);
      await this.sendCenter(me);
    });
  }

  /** A member who may invite accepts or declines an application. */
  answer(me: number, applicant: number, accept: boolean): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (!this.may(guild, me, 'invite')) throw new GuildFailure('not_allowed');
      const list = this.applications.get(guild.id) ?? [];
      if (!list.some((a) => a.id === applicant)) throw new GuildFailure('no_application');
      const drop = async (q: { query: (sql: string, args: unknown[]) => Promise<unknown> }) =>
        q.query('DELETE FROM guilds_applications WHERE character_id = $1 AND guild_id = $2', [
          applicant,
          guild.id,
        ]);
      const params = { name: this.nameOf(applicant) };
      if (!accept) {
        await drop(this.ctx.db);
        this.applications.set(
          guild.id,
          list.filter((a) => a.id !== applicant),
        );
        this.news([applicant], 'guilds.notice.declined_you', { guild: guild.name });
        this.push(guild);
        return;
      }
      await this.learn(applicant);
      if (this.byCharacter.has(applicant)) {
        await drop(this.ctx.db);
        this.applications.set(
          guild.id,
          list.filter((a) => a.id !== applicant),
        );
        this.push(guild);
        throw new GuildFailure('in_guild', params);
      }
      this.allowed(guild, this.masterOf(guild) ?? me, applicant, params);
      if (guild.members.size >= guild.slots) throw new GuildFailure('full');
      await this.ctx.db.transaction(async (tx) => {
        // Every application of the new member goes: it is in a guild now.
        await tx.query('DELETE FROM guilds_applications WHERE character_id = $1', [applicant]);
        await tx.query(
          'INSERT INTO guilds_members (character_id, guild_id, rank) VALUES ($1, $2, $3)',
          [applicant, guild.id, JOINER],
        );
        await this.log(tx, guild.id, 'joined', applicant, me);
      });
      for (const [g, l] of this.applications) {
        this.applications.set(
          g,
          l.filter((a) => a.id !== applicant),
        );
      }
      guild.members.set(applicant, { rank: JOINER, joinedAt: Date.now() });
      this.byCharacter.set(applicant, guild);
      this.joined(guild, applicant);
      this.news([...guild.members.keys()], 'guilds.notice.joined', params);
      this.push(guild);
    });
  }

  /** Reads the skills every guild (or one) bought. */
  private async readSkills(guildId?: number): Promise<void> {
    const rows = await this.ctx.db.query<Row>(
      guildId === undefined
        ? 'SELECT guild_id, skill, level FROM guilds_skills'
        : 'SELECT guild_id, skill, level FROM guilds_skills WHERE guild_id = $1',
      guildId === undefined ? [] : [guildId],
    );
    for (const r of rows)
      this.guilds.get(num(r.guild_id))?.skills.set(String(r.skill), num(r.level));
  }

  /** Puts guild rows (one per member) in memory. */
  private fill(rows: Row[]): void {
    for (const r of rows) {
      const id = num(r.id);
      let guild = this.guilds.get(id);
      if (!guild) {
        guild = {
          id,
          name: String(r.name),
          slots: num(r.slots),
          members: new Map(),
          notice: String(r.notice ?? ''),
          rankNames: ((r.rank_names as string[] | null) ?? []).map(String),
          rights: r.rights ? (r.rights as unknown[]).map(num) : null,
          symbol: r.hash
            ? {
                hash: String(r.hash),
                at: (r.symbol_at as Date).getTime(),
                version: num(r.version),
              }
            : null,
          symbolBlocked: r.symbol_blocked === true,
          points: num(r.points ?? 0),
          skills: new Map(),
        };
        if (r.hash) this.symbols.set(String(r.hash), (r.pixels as Buffer).toString('base64'));
        this.guilds.set(id, guild);
      }
      const characterId = num(r.character_id);
      guild.members.set(characterId, {
        rank: num(r.rank),
        joinedAt: (r.joined_at as Date).getTime(),
      });
      this.byCharacter.set(characterId, guild);
    }
  }

  /**
   * Reads one guild again from the tables (mended behind memory), or forgets it when gone. The
   * tables are read before anything in memory changes, so a chat line to the guild never finds
   * its members missing meanwhile.
   */
  private async reload(guildId: number): Promise<void> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT d.id, d.name, d.slots, d.notice, d.rank_names, d.rights, d.symbol_blocked, d.points,
              y.hash, y.pixels, y.version, y.at AS symbol_at, m.character_id, m.rank, m.joined_at
         FROM guilds_defs d JOIN guilds_members m ON m.guild_id = d.id
         LEFT JOIN guilds_symbols y ON y.guild_id = d.id
        WHERE d.id = $1 ORDER BY m.rank, m.joined_at`,
      [guildId],
    );
    const old = this.guilds.get(guildId);
    if (old) {
      for (const id of old.members.keys()) {
        if (this.byCharacter.get(id) === old) this.byCharacter.delete(id);
      }
      this.guilds.delete(guildId);
    }
    this.fill(rows);
    const fresh = this.guilds.get(guildId);
    if (fresh) await this.readSkills(guildId);
    if (fresh) {
      for (const id of fresh.members.keys()) await this.learn(id);
      this.push(fresh);
    }
  }

  /** Reads a character's name, level and job once. */
  private async learn(characterId: number): Promise<Known | undefined> {
    const have = this.known.get(characterId);
    if (have) return have;
    const c = await this.chars().service.get(characterId);
    if (!c) return undefined;
    const k = { name: c.name, level: c.level, job: c.jobId };
    this.known.set(characterId, k);
    return k;
  }

  private nameOf(characterId: number): string {
    return this.known.get(characterId)?.name ?? `#${characterId}`;
  }

  private levelOf(characterId: number): number {
    const loaded = this.chars().stats.ifLoaded(characterId);
    if (loaded) {
      const level = loaded.block.getLevel();
      const k = this.known.get(characterId);
      if (k) k.level = level;
      return level;
    }
    return this.known.get(characterId)?.level ?? 1;
  }

  /** The job's name key, from classes ('' without it). */
  private jobOf(characterId: number): string {
    const classes = this.ctx.modules.api<{
      service: { job(id: number): { name: string } | undefined };
    }>('classes');
    if (!classes) return '';
    const jobId =
      this.chars().stats.ifLoaded(characterId)?.jobId ?? this.known.get(characterId)?.job;
    return jobId === undefined ? '' : (classes.service.job(jobId)?.name ?? '');
  }

  // ---------------------------------------------------------------- reading

  private info(g: Guild): GuildInfo {
    return {
      id: g.id,
      name: g.name,
      slots: g.slots,
      members: [...g.members].map(([id, m]) => ({ id, rank: m.rank })),
    };
  }

  /** A character's guild and its rank there, or undefined (the switch aside). */
  guildOf(characterId: number): MemberInfo | undefined {
    const g = this.byCharacter.get(characterId);
    return g && { ...this.info(g), rank: g.members.get(characterId)!.rank };
  }

  all(): GuildInfo[] {
    return [...this.guilds.values()].map((g) => this.info(g));
  }

  /** The guild group (chat's channel, combat's and targeting's aims): none while off. */
  group(characterId: number): { id: string; members: number[] } | undefined {
    if (!this.settings().enabled) return undefined;
    const g = this.byCharacter.get(characterId);
    return g && { id: String(g.id), members: [...g.members.keys()] };
  }

  /** The symbol's hash on name tags: none while off, or with symbols off. */
  symbolFact(characterId: number): string | undefined {
    const s = this.settings();
    if (!s.enabled || !s.symbols) return undefined;
    return this.byCharacter.get(characterId)?.symbol?.hash;
  }

  /** A symbol's pixels (base64) by its hash, or '' when no guild has it. */
  symbolPixels(hash: string): string {
    return this.symbols.get(hash) ?? '';
  }

  /** The guild line on name tags: none while off. */
  fact(characterId: number): string | undefined {
    if (!this.settings().enabled) return undefined;
    return this.byCharacter.get(characterId)?.name;
  }

  /** The id of a character by its name (a player may be away), for commands. */
  async idByName(name: string): Promise<number | undefined> {
    return (await this.chars().service.findByName(name))?.id;
  }

  /** The id of the newest invite this character holds, for `/gaccept`. */
  latestInvite(to: number): number | undefined {
    let found: Invite | undefined;
    for (const i of this.invites.values()) {
      if (i.to === to && i.expiresAt > Date.now() && (!found || i.id > found.id)) found = i;
    }
    return found?.id;
  }

  // ---------------------------------------------------------------- presence

  /** The character's client is in the world: its state goes out at once. */
  async entered(characterId: number): Promise<void> {
    this.online.add(characterId);
    await this.learn(characterId);
    this.applySkills(characterId);
    const g = this.byCharacter.get(characterId);
    if (g) this.marked.add(g.id);
    this.sendState(characterId);
  }

  /** The character left the world: its invites end, and its guild shows it away. */
  left(characterId: number): void {
    this.online.delete(characterId);
    for (const [id, i] of this.invites) if (i.to === characterId) this.invites.delete(id);
    const g = this.byCharacter.get(characterId);
    if (g) this.marked.add(g.id);
  }

  leveled(characterId: number, level: number): void {
    const k = this.known.get(characterId);
    if (k) k.level = level;
    const g = this.byCharacter.get(characterId);
    if (g) this.marked.add(g.id);
  }

  renamed(characterId: number, name: string): void {
    const k = this.known.get(characterId);
    if (k) k.name = name;
    const g = this.byCharacter.get(characterId);
    if (g) this.marked.add(g.id);
  }

  // ---------------------------------------------------------------- actions

  private on(): void {
    if (!this.settings().enabled) throw new GuildFailure('off');
  }

  /** Founds a guild with this name, the character its master, for the fee. */
  create(me: number, raw: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const chars = this.chars();
      if (await chars.service.isTest(me)) throw new GuildFailure('test_play');
      await this.learn(me);
      if (this.byCharacter.has(me)) throw new GuildFailure('in_guild', { name: this.nameOf(me) });
      const s = this.settings();
      if (s.atCenter && !this.centers.has(me)) throw new GuildFailure('center');
      if (this.levelOf(me) < s.minLevel) throw new GuildFailure('level', { level: s.minLevel });
      const { min, max } = s.nameLength;
      const name = tidy(raw);
      const rules = { ...chars.service.nameRules(), min, max, pattern: GUILD_NAME };
      // Staff names and blocked words are looked for with the spaces taken out as well
      // ("Game Master", "G M Hall"), and each word alone ("Mod Team", "The GM Hall").
      const each = { ...rules, min: 1, max: Number.MAX_SAFE_INTEGER, pattern: /^[A-Za-z0-9]+$/u };
      if (
        checkName(rules, name) !== null ||
        checkName(rules, name.replace(/ /g, '')) !== null ||
        name.split(' ').some((word) => checkName(each, word) !== null)
      ) {
        throw new GuildFailure('name_invalid', { min, max });
      }
      let id = 0;
      try {
        await this.ctx.db.transaction(async (tx) => {
          const [row] = await tx.query<Row>(
            'INSERT INTO guilds_defs (game_id, name, slots) VALUES ($1, $2, $3) RETURNING id',
            [this.ctx.gameId, name, s.startSlots],
          );
          id = num(row!.id);
          await tx.query(
            'INSERT INTO guilds_members (character_id, guild_id, rank) VALUES ($1, $2, $3)',
            [me, id, MASTER],
          );
          await this.log(tx, id, 'founded', me);
          if (s.createFee > 0) await chars.gold.change(me, -s.createFee, 'guilds.create', tx);
        });
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw new GuildFailure('name_taken', { name });
        }
        if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
          throw new GuildFailure('fee', { amount: s.createFee });
        }
        throw err;
      }
      const guild: Guild = {
        id,
        name,
        slots: s.startSlots,
        members: new Map(),
        notice: '',
        rankNames: [],
        rights: null,
        symbol: null,
        symbolBlocked: false,
        points: 0,
        skills: new Map(),
      };
      guild.members.set(me, { rank: MASTER, joinedAt: Date.now() });
      this.guilds.set(id, guild);
      this.byCharacter.set(me, guild);
      this.joined(guild, me);
      this.news([me], 'guilds.notice.founded', { guild: name });
      this.push(guild);
      if (s.createFee > 0) await this.purseChanged(me);
    });
  }

  /** The founder's client shows the purse again (inventory sends it with the bag). */
  private async purseChanged(characterId: number): Promise<void> {
    try {
      await this.ctx.modules
        .api<{ changed(id: number): Promise<void> }>('inventory')
        ?.changed(characterId);
    } catch (err) {
      this.ctx.log.warn('guilds: the purse was not sent again', { err: String(err) });
    }
  }

  /** Invites a player, by name, to the inviter's guild. */
  invite(from: number, name: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(from);
      if (!guild) throw new GuildFailure('no_guild');
      const chars = this.chars();
      const target = await chars.service.findByName(name.trim());
      if (!target) throw new GuildFailure('not_found', { name });
      if ((await chars.service.isTest(from)) || (await chars.service.isTest(target.id))) {
        throw new GuildFailure('not_found', { name });
      }
      if (target.id === from) throw new GuildFailure('self');
      const params = { name: target.name };
      if (!this.may(guild, from, 'invite')) throw new GuildFailure('not_allowed');
      await this.learn(target.id);
      if (!this.online.has(target.id)) throw new GuildFailure('offline', params);
      this.allowed(guild, from, target.id, params);
      if (this.byCharacter.has(target.id)) throw new GuildFailure('in_guild', params);
      if (guild.members.size >= guild.slots) throw new GuildFailure('full');
      const now = Date.now();
      for (const i of this.invites.values()) {
        if (i.guildId === guild.id && i.to === target.id && i.expiresAt > now) {
          throw new GuildFailure('already_invited', params);
        }
      }
      await this.learn(from);
      const seconds = this.settings().inviteSeconds;
      const invite: Invite = {
        id: this.nextInvite++,
        guildId: guild.id,
        from,
        to: target.id,
        expiresAt: now + seconds * 1000,
      };
      this.invites.set(invite.id, invite);
      const from_ = this.nameOf(from);
      this.sendTo(target.id, invitedMessage, {
        id: invite.id,
        guild: guild.name,
        from: from_,
        seconds,
      });
      this.news([target.id], 'guilds.notice.invited_you', { from: from_, guild: guild.name });
      this.news([from], 'guilds.notice.invited', params);
    });
  }

  /**
   * The guild's side is its master's (design 06, 11.2): an invite crosses no side, then
   * friends' block list (the guard) has its say.
   */
  private allowed(
    guild: Guild,
    from: number,
    to: number,
    params: Record<string, string | number>,
  ): void {
    const factions = this.ctx.modules.api<FactionsApi>('factions');
    const master = this.masterOf(guild) ?? from;
    if (factions && !factions.allows(master, to, 'guild.invite')) {
      throw new GuildFailure('wrong_faction', params);
    }
    if (!this.chars().guards.check(from, to, 'guild.invite')) {
      throw new GuildFailure('blocked', params);
    }
  }

  /** Each rank's rights in this guild: its own, else the game's. */
  private rightsOf(guild: Guild): number[] {
    return guild.rights ?? defaultRights(this.settings());
  }

  /** Whether this member's rank may do `right` in its guild. */
  private may(guild: Guild, characterId: number, right: Right): boolean {
    const m = guild.members.get(characterId);
    return m !== undefined && may(this.rightsOf(guild), m.rank, right);
  }

  /** A rank's name as members see it: the guild's own, else the game's string key. */
  rankName(guild: Guild, rank: number): string {
    return guild.rankNames[rank - 1] || `guilds.rank.${rank}`;
  }

  private masterOf(guild: Guild): number | undefined {
    for (const [id, m] of guild.members) if (m.rank === MASTER) return id;
    return undefined;
  }

  accept(me: number, inviteId: number): Promise<void> {
    return this.serial(async () => {
      const invite = this.invites.get(inviteId);
      // Someone else's invite is not this player's to end.
      if (!invite || invite.to !== me) throw new GuildFailure('invite_gone');
      this.invites.delete(inviteId);
      if (invite.expiresAt <= Date.now()) throw new GuildFailure('invite_gone');
      this.on();
      await this.learn(me);
      if (this.byCharacter.has(me)) throw new GuildFailure('in_guild', { name: this.nameOf(me) });
      const guild = this.guilds.get(invite.guildId);
      if (!guild) throw new GuildFailure('invite_gone');
      // The sender must still be in the guild, of the rank to invite.
      const sender = guild.members.get(invite.from);
      if (!sender || !this.may(guild, invite.from, 'invite')) {
        throw new GuildFailure('invite_gone');
      }
      if (!this.online.has(invite.from)) {
        throw new GuildFailure('inviter_away', { name: this.nameOf(invite.from) });
      }
      this.allowed(guild, invite.from, me, { name: this.nameOf(me) });
      if (guild.members.size >= guild.slots) throw new GuildFailure('full');
      await this.ctx.db.transaction(async (tx) => {
        await tx.query(
          'INSERT INTO guilds_members (character_id, guild_id, rank) VALUES ($1, $2, $3)',
          [me, guild.id, JOINER],
        );
        await this.log(tx, guild.id, 'joined', me, invite.from);
      });
      guild.members.set(me, { rank: JOINER, joinedAt: Date.now() });
      this.byCharacter.set(me, guild);
      this.joined(guild, me);
      this.news([...guild.members.keys()], 'guilds.notice.joined', { name: this.nameOf(me) });
      this.push(guild);
    });
  }

  decline(me: number, inviteId: number): Promise<void> {
    return this.serial(async () => {
      const invite = this.invites.get(inviteId);
      if (!invite || invite.to !== me) throw new GuildFailure('invite_gone');
      this.invites.delete(inviteId);
      await this.learn(me);
      this.news([invite.from], 'guilds.notice.declined', { name: this.nameOf(me) });
    });
  }

  leave(me: number): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (guild.members.size === 1) {
        await this.end(guild, me);
        return;
      }
      if (guild.members.get(me)!.rank === MASTER) throw new GuildFailure('master_leaves');
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('DELETE FROM guilds_members WHERE character_id = $1', [me]);
        await this.log(tx, guild.id, 'left', me);
      });
      this.gone(guild, me);
      this.news([...guild.members.keys(), me], 'guilds.notice.left', { name: this.nameOf(me) });
      this.push(guild);
    });
  }

  kick(me: number, target: number): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      const them = guild.members.get(target);
      if (!them) throw new GuildFailure('not_member');
      const mine = guild.members.get(me)!.rank;
      if (!this.may(guild, me, 'kick')) throw new GuildFailure('not_allowed');
      await this.learn(target);
      if (them.rank <= mine) throw new GuildFailure('outranks', { name: this.nameOf(target) });
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('DELETE FROM guilds_members WHERE character_id = $1', [target]);
        await this.log(tx, guild.id, 'kicked', me, target);
      });
      this.gone(guild, target);
      this.news([...guild.members.keys()], 'guilds.notice.kicked', { name: this.nameOf(target) });
      this.news([target], 'guilds.notice.removed', { guild: guild.name });
      this.push(guild);
    });
  }

  /** Ends the guild; only its master, with the guild's name typed again. */
  disband(me: number, name: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (guild.members.get(me)!.rank !== MASTER) throw new GuildFailure('not_allowed');
      if (tidy(name).toLowerCase() !== guild.name.toLowerCase()) {
        throw new GuildFailure('confirm_name');
      }
      await this.end(guild, me);
    });
  }

  // ---------------------------------------------------------------- ranks (b77c)

  /** Gives a member a rank below the giver's own (2 to 5), with the right to change ranks. */
  setRank(me: number, target: number, rank: number): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      const them = guild.members.get(target);
      if (!them) throw new GuildFailure('not_member');
      if (target === me) throw new GuildFailure('self');
      if (!this.may(guild, me, 'promote')) throw new GuildFailure('not_allowed');
      const mine = guild.members.get(me)!.rank;
      await this.learn(target);
      if (them.rank <= mine) throw new GuildFailure('outranks', { name: this.nameOf(target) });
      if (!Number.isInteger(rank) || rank <= mine || rank < 2 || rank > 5) {
        throw new GuildFailure('bad_rank');
      }
      if (rank === them.rank) return;
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('UPDATE guilds_members SET rank = $2 WHERE character_id = $1', [
          target,
          rank,
        ]);
        await this.log(tx, guild.id, 'rank', me, target);
      });
      them.rank = rank;
      this.news([...guild.members.keys()], 'guilds.notice.promoted', {
        name: this.nameOf(target),
        rank: this.rankName(guild, rank),
      });
      this.push(guild);
    });
  }

  /** The master hands the guild to a member and becomes rank 2. */
  handOver(me: number, target: number): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (guild.members.get(me)!.rank !== MASTER) throw new GuildFailure('not_allowed');
      if (target === me) throw new GuildFailure('self');
      const them = guild.members.get(target);
      if (!them) throw new GuildFailure('not_member');
      await this.learn(target);
      await this.passMaster(guild, me, target, 'master');
      this.news([...guild.members.keys()], 'guilds.notice.master', { name: this.nameOf(target) });
    });
  }

  /** Rank 1 moves from `from` (who becomes 2) to `to`, in one transaction; the state goes out. */
  private async passMaster(guild: Guild, from: number, to: number, kind: 'master' | 'away') {
    await this.ctx.db.transaction(async (tx) => {
      await tx.query('UPDATE guilds_members SET rank = 2 WHERE character_id = $1', [from]);
      await tx.query('UPDATE guilds_members SET rank = 1 WHERE character_id = $1', [to]);
      await this.log(tx, guild.id, kind, to, from);
    });
    guild.members.get(from)!.rank = 2;
    guild.members.get(to)!.rank = MASTER;
    this.marked.add(guild.id);
    this.push(guild);
    // The guild's side is its master's: chat and the name tags read it again.
    for (const id of guild.members.keys()) this.chat()?.refresh(id);
  }

  /** Writes the guild notice ('' clears it), with the right to. */
  setNotice(me: number, raw: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (!this.may(guild, me, 'notice')) throw new GuildFailure('not_allowed');
      // One line: breaks and control letters become spaces.
      const text = raw.normalize('NFKC').replace(CONTROL, ' ').trim();
      const max = this.settings().noticeLength;
      if ([...text].length > max) throw new GuildFailure('notice_long', { max });
      // Chat's word filter, as for mail: blocked words refuse it, masked ones are masked.
      const checked = this.chat()?.filter().apply(text);
      if (checked?.blocked) throw new GuildFailure('notice_blocked');
      const shown = checked?.text ?? text;
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('UPDATE guilds_defs SET notice = $2 WHERE id = $1', [guild.id, shown]);
        await this.log(tx, guild.id, 'notice', me);
      });
      guild.notice = shown;
      if (shown !== '') {
        this.news([...guild.members.keys()], 'guilds.notice.notice', { text: shown });
      }
      this.push(guild);
    });
  }

  /**
   * The master names ranks 2 to 5 ('' keeps the game's) and sets their rights; rank 1 keeps
   * its name rule and every right.
   */
  setRanks(me: number, names: readonly string[], rights: readonly number[]): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (guild.members.get(me)!.rank !== MASTER) throw new GuildFailure('not_allowed');
      if (names.length !== 5 || rights.length !== 5) throw new GuildFailure('bad_rank');
      const rules = { ...this.chars().service.nameRules(), min: 1, max: 16, pattern: GUILD_NAME };
      const each = { ...rules, max: Number.MAX_SAFE_INTEGER, pattern: /^[A-Za-z0-9]+$/u };
      const tidyNames = names.map((n, i) => (i === 0 ? '' : tidy(n)));
      for (const n of tidyNames) {
        if (n === '') continue;
        if (checkName(rules, n) !== null || n.split(' ').some((w) => checkName(each, w) !== null)) {
          throw new GuildFailure('rank_name_invalid');
        }
      }
      const all = defaultRights(this.settings())[0]!;
      const fixed = rights.map((r, i) => (i === 0 ? all : (r | 0) & all));
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('UPDATE guilds_defs SET rank_names = $2, rights = $3 WHERE id = $1', [
          guild.id,
          tidyNames,
          fixed,
        ]);
        await this.log(tx, guild.id, 'ranks', me);
      });
      guild.rankNames = tidyNames;
      guild.rights = fixed;
      this.news([...guild.members.keys()], 'guilds.notice.ranks', {});
      this.push(guild);
    });
  }

  // ---------------------------------------------------------------- places (b77e)

  /** The master buys `slotStep` more places, up to `maxSlots`, for the next price. */
  buySlots(me: number): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (guild.members.get(me)!.rank !== MASTER) throw new GuildFailure('not_allowed');
      const s = this.settings();
      if (guild.slots >= s.maxSlots) throw new GuildFailure('max_slots', { max: s.maxSlots });
      const price = slotPrice(s, guild.slots);
      const slots = Math.min(s.maxSlots, guild.slots + s.slotStep);
      try {
        await this.ctx.db.transaction(async (tx) => {
          await tx.query('UPDATE guilds_defs SET slots = $2 WHERE id = $1', [guild.id, slots]);
          await this.log(tx, guild.id, 'slots', me);
          if (price > 0) await this.chars().gold.change(me, -price, 'guilds.slots', tx);
        });
      } catch (err) {
        if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
          throw new GuildFailure('slot_fee', { amount: price });
        }
        throw err;
      }
      guild.slots = slots;
      this.news([...guild.members.keys()], 'guilds.notice.slots', { slots });
      this.push(guild);
      if (price > 0) await this.purseChanged(me);
    });
  }

  // ---------------------------------------------------------------- the symbol (b77h)

  /**
   * Draws the guild's symbol (design 16.4): the symbol right, not blocked by GMs, 16x16 with
   * each pixel clear or drawn, once in `symbolHours`, for `symbolFee` gold taken with the row.
   */
  setSymbol(me: number, base64: string, now = Date.now()): Promise<void> {
    return this.serial(async () => {
      this.on();
      const s = this.settings();
      if (!s.symbols) throw new GuildFailure('symbols_off');
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (!this.may(guild, me, 'symbol')) throw new GuildFailure('not_allowed');
      if (guild.symbolBlocked) throw new GuildFailure('symbol_blocked');
      const px = readSymbol(base64);
      if (!px) throw new GuildFailure('symbol_invalid');
      const wait = this.symbolWait(guild, now);
      if (wait > 0) throw new GuildFailure('symbol_soon', { hours: Math.ceil(wait / 3_600_000) });
      const hash = symbolHash(px);
      if (guild.symbol?.hash === hash) return;
      let version = 0;
      try {
        await this.ctx.db.transaction(async (tx) => {
          const [row] = await tx.query<Row>(
            `INSERT INTO guilds_symbols (guild_id, pixels, hash, editor_id, at)
             VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0))
             ON CONFLICT (guild_id) DO UPDATE SET pixels = $2, hash = $3, editor_id = $4,
               at = to_timestamp($5 / 1000.0), version = guilds_symbols.version + 1
             RETURNING version`,
            [guild.id, px, hash, me, now],
          );
          version = num(row!.version);
          await this.log(tx, guild.id, 'symbol', me);
          if (s.symbolFee > 0)
            await this.chars().gold.change(me, -s.symbolFee, 'guilds.symbol', tx);
        });
      } catch (err) {
        if (err instanceof CharacterFailure && err.code === 'not_enough_gold') {
          throw new GuildFailure('symbol_fee', { amount: s.symbolFee });
        }
        throw err;
      }
      this.symbols.set(hash, px.toString('base64'));
      guild.symbol = { hash, at: now, version };
      this.symbolChanged(guild);
      this.news([...guild.members.keys()], 'guilds.notice.symbol', {});
      if (s.symbolFee > 0) await this.purseChanged(me);
    });
  }

  /** Milliseconds before the guild may change its symbol again (0: now). */
  private symbolWait(guild: Guild, now = Date.now()): number {
    if (!guild.symbol) return 0;
    return Math.max(0, guild.symbol.at + this.settings().symbolHours * 3_600_000 - now);
  }

  /** A GM takes a guild's symbol away (moderation); the guild may draw again at once. */
  resetSymbol(guildId: number, by: number | null): Promise<boolean> {
    return this.serial(async () => {
      const guild = this.guilds.get(guildId);
      if (!guild) return false;
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('DELETE FROM guilds_symbols WHERE guild_id = $1', [guildId]);
        await this.log(tx, guildId, 'symbol_reset', by ?? 0);
      });
      guild.symbol = null;
      this.symbolChanged(guild);
      return true;
    });
  }

  /** A GM stops (or lets again) a guild changing its symbol. */
  blockSymbol(guildId: number, blocked: boolean, by: number | null): Promise<boolean> {
    return this.serial(async () => {
      const guild = this.guilds.get(guildId);
      if (!guild) return false;
      await this.ctx.db.transaction(async (tx) => {
        await tx.query('UPDATE guilds_defs SET symbol_blocked = $2 WHERE id = $1', [
          guildId,
          blocked,
        ]);
        await this.log(tx, guildId, blocked ? 'symbol_block' : 'symbol_unblock', by ?? 0);
      });
      guild.symbolBlocked = blocked;
      this.push(guild);
      return true;
    });
  }

  /** Nearby clients see a new symbol at once: the name tags' facts are read again. */
  private symbolChanged(guild: Guild): void {
    this.push(guild);
    this.ctx.modules.api<{ refresh(): void }>('players')?.refresh();
  }

  // ---------------------------------------------------------------- points and skills (b77f, b77g)

  private skillDefs(): Map<string, GuildSkillDef> {
    const out = new Map<string, GuildSkillDef>();
    for (const d of this.ctx.content.snapshot().all(guildSkills).values()) out.set(d.key, d);
    return out;
  }

  /** A member's activity earns its guild points (up to `maxPoints`); kept at once. */
  earn(characterId: number, why: 'level' | 'quest'): Promise<void> {
    return this.serial(async () => {
      const s = this.settings();
      if (!s.enabled) return;
      const guild = this.byCharacter.get(characterId);
      if (!guild) return;
      const amount = why === 'level' ? s.pointsPerLevel : s.pointsPerQuest;
      const next = Math.min(s.maxPoints, guild.points + amount);
      if (amount <= 0 || next === guild.points) return;
      guild.points = next;
      await this.ctx.db.query('UPDATE guilds_defs SET points = $2 WHERE id = $1', [guild.id, next]);
      this.push(guild);
    });
  }

  /** Buys the next level of a guild skill with guild points; every member gets it at once. */
  learnSkill(me: number, key: string): Promise<void> {
    return this.serial(async () => {
      this.on();
      const guild = this.byCharacter.get(me);
      if (!guild) throw new GuildFailure('no_guild');
      if (!this.may(guild, me, 'skills')) throw new GuildFailure('not_allowed');
      const def = this.skillDefs().get(key);
      if (!def) throw new GuildFailure('no_skill');
      const level = guild.skills.get(key) ?? 0;
      if (level >= def.max_level) throw new GuildFailure('skill_max');
      const cost = skillCost(def, level);
      if (guild.points < cost) throw new GuildFailure('points', { amount: cost });
      await this.ctx.db.transaction(async (tx) => {
        const done = await tx.query(
          'UPDATE guilds_defs SET points = points - $2 WHERE id = $1 AND points >= $2 RETURNING id',
          [guild.id, cost],
        );
        if (done.length === 0) throw new GuildFailure('points', { amount: cost });
        await tx.query(
          `INSERT INTO guilds_skills (guild_id, skill, level) VALUES ($1, $2, 1)
           ON CONFLICT (guild_id, skill) DO UPDATE SET level = guilds_skills.level + 1`,
          [guild.id, key],
        );
        await this.log(tx, guild.id, 'skill', me);
      });
      guild.points -= cost;
      guild.skills.set(key, level + 1);
      for (const id of guild.members.keys()) this.applySkills(id);
      this.news([...guild.members.keys()], 'guilds.notice.skill', {
        skill: def.name || def.key,
        level: level + 1,
      });
      this.push(guild);
    });
  }

  /**
   * A member's guild skills as stat modifiers (source `guild:<key>`), applied again in full;
   * a character out of a guild has none. Only characters in the world have stats loaded.
   */
  applySkills(characterId: number): void {
    const stats = this.chars().stats;
    if (!stats.ifLoaded(characterId)) return;
    const defs = this.skillDefs();
    for (const key of defs.keys()) stats.removeBySource(characterId, `guild:${key}`);
    const guild = this.settings().enabled ? this.byCharacter.get(characterId) : undefined;
    if (!guild) return;
    for (const [key, level] of guild.skills) {
      const def = defs.get(key);
      if (!def) continue;
      for (const m of def.modifiers) {
        stats.addModifier(characterId, {
          source: `guild:${key}`,
          stat: m.stat,
          stage: m.stage,
          value: m.value * Math.min(level, def.max_level),
        });
      }
    }
  }

  /** Every member in the world gets their guild skills again (content or settings changed). */
  reapplySkills(): void {
    for (const id of this.online) this.applySkills(id);
  }

  // ---------------------------------------------------------------- the master (b77d)

  /**
   * A master away longer than `awayDays` (not in the world, last in before then) passes the
   * guild to the member of the best rank, then the longest in, who played in that time; with
   * none, the guild stays as it is.
   */
  checkAway(now = Date.now()): Promise<void> {
    return this.serial(async () => {
      const days = this.settings().awayDays;
      if (!this.settings().enabled || days <= 0) return;
      const cutoff = now - days * 86_400_000;
      const chars = this.chars().service;
      const lastIn = async (id: number): Promise<number> => {
        if (this.online.has(id)) return now;
        const c = await chars.get(id);
        // Never in yet (a row written behind the game): not counted as away.
        return c?.lastLogin ? Date.parse(c.lastLogin) : now;
      };
      for (const guild of [...this.guilds.values()]) {
        const master = this.masterOf(guild);
        if (master === undefined || (await lastIn(master)) >= cutoff) continue;
        const order = [...guild.members]
          .filter(([id]) => id !== master)
          .sort((a, b) => a[1].rank - b[1].rank || a[1].joinedAt - b[1].joinedAt || a[0] - b[0]);
        let next: number | undefined;
        for (const [id] of order) {
          if ((await lastIn(id)) >= cutoff) {
            next = id;
            break;
          }
        }
        if (next === undefined) continue;
        await this.learn(master);
        await this.learn(next);
        await this.passMaster(guild, master, next, 'away');
        this.news([...guild.members.keys()], 'guilds.notice.master_away', {
          old: this.nameOf(master),
          name: this.nameOf(next),
        });
      }
    });
  }

  /**
   * A member who changes side leaves a guild of the old side (owner, faction-switching); a
   * master passes rank 1 on as when deleted. The guild's side is its new master's.
   */
  /**
   * A side was chosen or changed (owner, 18 November): a guild always follows its master's side.
   * The master changed: every member on another side leaves, with a notice (members with no side
   * yet stay). Anyone else who is now on a side other than the master's leaves.
   */
  async sideChanged(characterId: number): Promise<void> {
    const guild = this.byCharacter.get(characterId);
    if (!guild) return;
    await this.learn(characterId);
    const master = this.masterOf(guild);
    if (master === characterId) {
      const side = this.sideOf(characterId);
      for (const id of [...guild.members.keys()]) {
        const theirs = this.sideOf(id);
        if (id === characterId || theirs === null || theirs === side) continue;
        const everyone = [...guild.members.keys()];
        await this.leaveFor(id, false);
        this.news(everyone, 'guilds.notice.side_follow', {
          master: this.nameOf(characterId),
          name: this.nameOf(id),
        });
      }
      return;
    }
    const mine = this.sideOf(characterId);
    const theirs = master === undefined ? null : this.sideOf(master);
    if (mine === null || theirs === null || mine === theirs) return;
    const others = [...guild.members.keys()].filter((id) => id !== characterId);
    await this.leaveFor(characterId, false);
    this.news([...others, characterId], 'guilds.notice.side', { name: this.nameOf(characterId) });
  }

  /** The guild ends: every member leaves, its rows go, the log keeps a line. */
  private async end(guild: Guild, by: number): Promise<void> {
    await this.ctx.db.transaction(async (tx) => {
      await this.log(tx, guild.id, 'disbanded', by);
      await tx.query('DELETE FROM guilds_defs WHERE id = $1', [guild.id]);
    });
    const members = [...guild.members.keys()];
    for (const id of members) this.gone(guild, id);
    this.guilds.delete(guild.id);
    for (const [id, i] of this.invites) if (i.guildId === guild.id) this.invites.delete(id);
    this.news(members, 'guilds.notice.disbanded', { guild: guild.name });
  }

  /**
   * A character deleted or purged leaves its guild: a master passes rank 1 to the member of
   * the best rank, then the longest in; a guild left empty ends. The tables are mended alone
   * (a guild written behind this server too), then the guild is read again. A purge also
   * takes every log line that names the character.
   */
  private leaveFor(characterId: number, purge: boolean): Promise<void> {
    return this.serial(async () => {
      const touched = await this.ctx.db.transaction(async (tx) => {
        const named = await tx.query<Row>(
          'SELECT guild_id, rank FROM guilds_members WHERE character_id = $1',
          [characterId],
        );
        const ids: number[] = [];
        for (const r of named) {
          const guildId = num(r.guild_id);
          ids.push(guildId);
          await tx.query('DELETE FROM guilds_members WHERE character_id = $1', [characterId]);
          const rest = await tx.query<Row>(
            'SELECT character_id FROM guilds_members WHERE guild_id = $1 ORDER BY rank, joined_at, character_id',
            [guildId],
          );
          if (rest.length === 0) {
            await this.log(tx, guildId, 'disbanded', characterId);
            await tx.query('DELETE FROM guilds_defs WHERE id = $1', [guildId]);
            continue;
          }
          await this.log(tx, guildId, 'left', characterId);
          if (num(r.rank) === MASTER) {
            const next = num(rest[0]!.character_id);
            await tx.query('UPDATE guilds_members SET rank = $2 WHERE character_id = $1', [
              next,
              MASTER,
            ]);
            await this.log(tx, guildId, 'master', next, purge ? null : characterId);
          }
        }
        await tx.query('DELETE FROM guilds_applications WHERE character_id = $1', [characterId]);
        if (purge) {
          await tx.query('UPDATE guilds_symbols SET editor_id = NULL WHERE editor_id = $1', [
            characterId,
          ]);
          await tx.query('DELETE FROM guilds_log WHERE character_id = $1 OR other_id = $1', [
            characterId,
          ]);
        }
        return ids;
      });
      const held = this.byCharacter.get(characterId);
      if (held) this.gone(held, characterId);
      for (const id of touched) await this.reload(id);
      if (held && !touched.includes(held.id)) await this.reload(held.id);
      if (purge) this.known.delete(characterId);
    });
  }

  /** A deleted character leaves its guild. */
  deleted(characterId: number): Promise<void> {
    return this.leaveFor(characterId, false);
  }

  /** A purged character leaves its guild and its log lines go (design 2.26.7). */
  purged(characterId: number): Promise<void> {
    return this.leaveFor(characterId, true);
  }

  // ---------------------------------------------------------------- membership

  private joined(guild: Guild, characterId: number): void {
    this.applySkills(characterId);
    this.ctx.events.emit(standardEvents.guildJoined, { characterId, guildId: guild.id });
    this.chat()?.refresh(characterId);
  }

  /** A member is out of the guild in memory: its event, its channel and an empty state. */
  private gone(guild: Guild, characterId: number): void {
    guild.members.delete(characterId);
    // The invites this member sent end with their place in the guild.
    for (const [id, i] of this.invites) {
      if (i.from !== characterId || i.guildId !== guild.id) continue;
      this.invites.delete(id);
      this.sendTo(i.to, inviteGoneMessage, { id });
    }
    if (this.byCharacter.get(characterId) === guild) this.byCharacter.delete(characterId);
    this.applySkills(characterId);
    this.ctx.events.emit(standardEvents.guildLeft, { characterId, guildId: guild.id });
    this.chat()?.refresh(characterId);
    this.sendState(characterId);
  }

  private async log(
    tx: Queryable,
    guildId: number,
    kind:
      | 'founded'
      | 'joined'
      | 'left'
      | 'kicked'
      | 'disbanded'
      | 'master'
      | 'away'
      | 'rank'
      | 'notice'
      | 'ranks'
      | 'slots'
      | 'symbol'
      | 'symbol_reset'
      | 'symbol_block'
      | 'symbol_unblock'
      | 'skill',
    characterId: number,
    otherId: number | null = null,
  ): Promise<void> {
    await tx.query(
      'INSERT INTO guilds_log (guild_id, kind, character_id, other_id) VALUES ($1, $2, $3, $4)',
      [guildId, kind, characterId, otherId],
    );
  }

  // ---------------------------------------------------------------- telling

  /** Ends invites past their time and sends each changed guild's state. */
  flush(): void {
    const now = Date.now();
    for (const [id, i] of this.invites) {
      if (i.expiresAt > now) continue;
      this.invites.delete(id);
      this.sendTo(i.to, inviteGoneMessage, { id });
    }
    for (const id of this.marked) {
      const g = this.guilds.get(id);
      if (g) this.push(g);
    }
    this.marked.clear();
  }

  /** The settings changed: everyone in the world gets the state, members their channels. */
  settingsChanged(): void {
    this.reapplySkills();
    for (const id of this.online) {
      this.sendState(id);
      if (this.byCharacter.has(id)) this.chat()?.refresh(id);
    }
  }

  private view(characterId: number): GuildStateView {
    const s = this.settings();
    const g = this.byCharacter.get(characterId);
    const base = {
      on: s.enabled,
      slots: g?.slots ?? s.startSlots,
      inviteRank: s.inviteRank,
      kickRank: s.kickRank,
      fee: s.createFee,
      minLevel: Math.min(65535, s.minLevel),
      nameMin: s.nameLength.min,
      nameMax: s.nameLength.max,
      noticeMax: s.noticeLength,
      slotStep: s.slotStep,
      maxSlots: s.maxSlots,
      symbols: s.symbols,
      symbolFee: s.symbolFee,
      symbolHours: s.symbolHours,
    };
    if (!g || !s.enabled) {
      return {
        ...base,
        id: 0,
        name: '',
        rank: 0,
        members: [],
        notice: '',
        rankNames: [],
        rights: defaultRights(s),
        slotPrice: 0,
        symbol: '',
        symbolWait: 0,
        symbolBlocked: false,
        points: 0,
        skills: [],
        atCenter: s.atCenter,
        applications: [],
      };
    }
    const members: GuildMemberView[] = [...g.members]
      .sort((a, b) => a[1].rank - b[1].rank || a[1].joinedAt - b[1].joinedAt || a[0] - b[0])
      .map(([id, m]) => ({
        id,
        name: this.nameOf(id),
        level: Math.min(65535, this.levelOf(id)),
        job: this.jobOf(id),
        rank: m.rank,
        online: this.online.has(id),
      }));
    return {
      ...base,
      id: g.id,
      name: g.name,
      rank: g.members.get(characterId)!.rank,
      members,
      notice: g.notice,
      rankNames: [0, 1, 2, 3, 4].map((i) => g.rankNames[i] ?? ''),
      rights: this.rightsOf(g),
      slotPrice: g.slots >= s.maxSlots ? 0 : Math.min(4_294_967_295, slotPrice(s, g.slots)),
      symbol: s.symbols ? (g.symbol?.hash ?? '') : '',
      symbolWait: Math.ceil(this.symbolWait(g) / 1000),
      symbolBlocked: g.symbolBlocked,
      points: Math.min(4_294_967_295, g.points),
      atCenter: s.atCenter,
      applications: this.may(g, characterId, 'invite')
        ? (this.applications.get(g.id) ?? []).map((a) => ({
            id: a.id,
            name: this.nameOf(a.id),
            level: Math.min(65535, this.levelOf(a.id)),
            job: this.jobOf(a.id),
            note: a.note,
          }))
        : [],
      skills: [...this.skillDefs().values()].map((d) => {
        const level = Math.min(255, g.skills.get(d.key) ?? 0);
        return {
          key: d.key,
          name: d.name,
          description: d.description,
          level,
          max: d.max_level,
          cost: level >= d.max_level ? 0 : Math.min(4_294_967_295, skillCost(d, level)),
        };
      }),
    };
  }

  private sendState(characterId: number): void {
    this.sendTo(characterId, stateMessage, this.view(characterId));
  }

  /** Sends the guild's state to its members in the world. */
  private push(guild: Guild): void {
    for (const id of guild.members.keys()) this.sendState(id);
  }

  /** News for some characters: a chat system line with chat, else a notice; never both. */
  news(to: readonly number[], key: string, params: Record<string, string | number>): void {
    const chat = this.chat();
    if (chat) chat.notice(to, key, params);
    else for (const id of to) this.notice(id, key, params, false);
  }

  private notice(
    characterId: number,
    messageKey: string,
    params: Record<string, string | number>,
    refused: boolean,
  ): void {
    this.sendTo(characterId, noticeMessage, { messageKey, refused, params: wire(params) });
  }

  /** Runs a player's action and tells the player why it was refused. */
  async handle(characterId: number, action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (err) {
      if (err instanceof GuildFailure) {
        this.notice(characterId, err.key, err.params, true);
        return;
      }
      this.ctx.log.error('a guild action failed', { characterId, err: String(err) });
      this.notice(characterId, 'guilds.error.failed', {}, true);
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

export type { GuildError };
