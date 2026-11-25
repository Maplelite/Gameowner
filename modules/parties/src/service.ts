import {
  standardEvents,
  type Connection,
  type EntityId,
  type MessageDef,
  type ModuleContext,
  type Queryable,
} from '@mmorpg/sdk';
import type { CharactersApi, ExpAward, ExpShare } from '@mmorpg/module-characters';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { Credit, DropInfo } from '@mmorpg/module-loot';
import { PartyFailure, type PartyError } from './errors.js';
import {
  invitedMessage,
  inviteGoneMessage,
  noticeMessage,
  stateMessage,
  type PartyMemberView,
  type PartyStateView,
} from './messages.js';
import { LOOT_RULES, type LootRule } from './loot-rules.js';
import type { PartySettings } from './settings.js';

/** A member as the server keeps it. */
export interface Member {
  characterId: number;
  joinedAt: number;
  /** Since when it has been out of the world (ms); null while it is in. */
  offlineSince: number | null;
  /**
   * When it last came into a map, earned EXP or acted in the party (ms; memory only): the
   * offline rules pass the lead to the most recently active member in the world.
   */
  activeAt: number;
}

export interface Party {
  id: number;
  leader: number;
  name: string;
  lootRule: LootRule;
  members: Map<number, Member>;
  /** Round robin: how many drops went round already. */
  turn: number;
}

/** A pending invite. It is not saved: a restart ends it. */
interface Invite {
  id: number;
  from: number;
  to: number;
  expiresAt: number;
}

/**
 * A check another module adds to every invite (factions: parties stay within one side,
 * owner, faction-separation). It returns a refusal code (or a `module.code` key of its
 * own) to refuse, or undefined to allow.
 */
export type InviteCheck = (
  from: number,
  to: number,
) => PartyError | `${string}.${string}` | undefined;

/** Where an online member stands. */
interface Presence {
  entity: EntityId;
  spaceId: string;
  mapId: number;
}

/** What a character looks like in a party window, kept for members who are away. */
interface Known {
  name: string;
  level: number;
  job: number;
  hp: number;
}

/**
 * What a hot reload hands over: who is where, the invites, the checks others added and the
 * names read so far (an inviter in no party is known only from its invite).
 */
export interface PartiesState {
  online: Map<number, Presence>;
  invites: Map<number, Invite>;
  nextInvite: number;
  checks: Map<string, InviteCheck>;
  known?: Map<number, Known>;
}

/** A party as other modules read it. */
export interface PartyInfo {
  id: number;
  leader: number;
  lootRule: LootRule;
  /** Every member, in the order they joined; away ones too. */
  members: number[];
}

type Row = Record<string, unknown>;

const num = (v: unknown): number => Number(v);

/** A string key's parameters as the wire wants them. */
const wire = (params: Record<string, string | number>) =>
  Object.entries(params).map(([key, value]) => ({ key, value: String(value) }));

const byId = (a: number, b: number) => a - b;

/**
 * parties (design 2.14.4): who is in which party and who leads it, saved at once in one
 * transaction per change, with the invites (memory only, they expire), the EXP distributor
 * and the loot and gold rules that plug into characters and loot, the group provider of
 * kind `party`, and the state the party window shows. All changes run one after another,
 * so two accepts at once cannot pass the size cap.
 */
export class PartyService {
  private parties = new Map<number, Party>();
  private readonly byCharacter = new Map<number, Party>();
  private online = new Map<number, Presence>();
  private invites = new Map<number, Invite>();
  private nextInvite = 1;
  checks = new Map<string, InviteCheck>();
  private known = new Map<number, Known>();
  /** The last state sent for each party, to send only what changed. */
  private readonly lastSent = new Map<number, string>();
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => PartySettings,
  ) {}

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  serialize(): PartiesState {
    return {
      online: this.online,
      invites: this.invites,
      nextInvite: this.nextInvite,
      checks: this.checks,
      known: this.known,
    };
  }

  takeOver(state: PartiesState): void {
    this.online = state.online;
    this.invites = state.invites;
    this.nextInvite = state.nextInvite;
    this.checks = state.checks;
    if (state.known) this.known = state.known;
  }

  /** Adds a check to every invite; the function returned takes it away. */
  addInviteCheck(name: string, check: InviteCheck): () => void {
    if (this.checks.has(name)) throw new Error(`${name} is already registered`);
    this.checks.set(name, check);
    return () => {
      if (this.checks.get(name) === check) this.checks.delete(name);
    };
  }

  /** Runs `fn` after every change before it; a failed one does not stop the next. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  // ---------------------------------------------------------------- loading

  /**
   * Reads every party. Members that were in the world when the server stopped are marked
   * away from now, so the offline clocks run from the restart.
   */
  async load(): Promise<void> {
    const rows = await this.ctx.db.query<Row>(
      `SELECT d.id, d.leader_character_id, d.name, d.loot_rule, m.character_id,
              m.joined_at, m.offline_since
         FROM parties_defs d JOIN parties_members m ON m.party_id = d.id
        ORDER BY d.id, m.joined_at, m.character_id`,
    );
    this.parties.clear();
    this.byCharacter.clear();
    const now = Date.now();
    const stale: number[] = [];
    for (const r of rows) {
      const id = num(r.id);
      let party = this.parties.get(id);
      if (!party) {
        const rule = String(r.loot_rule) as LootRule;
        party = {
          id,
          leader: num(r.leader_character_id),
          name: String(r.name),
          lootRule: LOOT_RULES.includes(rule) ? rule : 'shared',
          members: new Map(),
          turn: 0,
        };
        this.parties.set(id, party);
      }
      const characterId = num(r.character_id);
      const since = r.offline_since ? (r.offline_since as Date).getTime() : null;
      const away = !this.online.has(characterId);
      if (away && since === null) stale.push(characterId);
      const joinedAt = (r.joined_at as Date).getTime();
      party.members.set(characterId, {
        characterId,
        joinedAt,
        offlineSince: away ? (since ?? now) : null,
        activeAt: joinedAt,
      });
      this.byCharacter.set(characterId, party);
    }
    if (stale.length > 0) {
      await this.ctx.db.query(
        'UPDATE parties_members SET offline_since = now() WHERE character_id = ANY($1::bigint[]) AND offline_since IS NULL',
        [stale],
      );
    }
    for (const id of this.byCharacter.keys()) await this.learn(id);
  }

  /** Reads a character's name, level and class once, for the window and the roster. */
  private async learn(characterId: number): Promise<Known | undefined> {
    const have = this.known.get(characterId);
    if (have) return have;
    const c = await this.chars().service.get(characterId);
    if (!c) return undefined;
    const k = { name: c.name, level: c.level, job: c.jobId, hp: 100 };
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

  // ---------------------------------------------------------------- reading

  partyOf(characterId: number): PartyInfo | undefined {
    const p = this.byCharacter.get(characterId);
    return p && this.info(p);
  }

  private info(p: Party): PartyInfo {
    return { id: p.id, leader: p.leader, lootRule: p.lootRule, members: [...p.members.keys()] };
  }

  /** Every party (tests, tools). */
  all(): PartyInfo[] {
    return [...this.parties.values()].map((p) => this.info(p));
  }

  /** Whether the character is in the world, and so counts for sharing and the window. */
  isOnline(characterId: number): boolean {
    return this.online.has(characterId);
  }

  /** The bodies of the party members in the same map as `entity`, itself included. */
  members(entity: EntityId): EntityId[] {
    const who = this.characterAt(entity);
    if (who === undefined) return [entity];
    const here = this.online.get(who)!;
    const party = this.byCharacter.get(who);
    if (!party) return [entity];
    const out: EntityId[] = [];
    for (const id of party.members.keys()) {
      const p = this.online.get(id);
      if (p && p.spaceId === here.spaceId) out.push(p.entity);
    }
    return out;
  }

  /** The bodies of the party members within `radius` pixels of `entity`, itself included. */
  inRange(entity: EntityId, radius: number): EntityId[] {
    const world = this.world();
    const at = world.position(entity);
    if (!at) return [entity];
    return this.members(entity).filter((other) => {
      if (other === entity) return true;
      const p = world.position(other);
      return p !== undefined && Math.hypot(p.x - at.x, p.y - at.y) <= radius;
    });
  }

  private characterAt(entity: EntityId): number | undefined {
    for (const [id, p] of this.online) if (p.entity === entity) return id;
    return undefined;
  }

  /** The id of a character by its name (a player may be away), for commands. */
  async idByName(name: string): Promise<number | undefined> {
    return (await this.chars().service.findByName(name))?.id;
  }

  /** The id of the newest invite this character holds, for `/paccept`. */
  latestInvite(to: number): number | undefined {
    let found: Invite | undefined;
    for (const i of this.invites.values()) {
      if (i.to === to && i.expiresAt > Date.now() && (!found || i.id > found.id)) found = i;
    }
    return found?.id;
  }

  // ---------------------------------------------------------------- hooks other modules ask

  /**
   * characters' EXP distributor (owner, party-sharing: modern MapleStory): EXP a member
   * earns from a kill is shared among the members on its map whose level is within the
   * range, with a bonus for each member sharing past the first. The rest of an uneven split
   * goes to whoever earned it. Passes (undefined) for other sources, a lone member and
   * anyone not in a party.
   */
  distribute = (award: ExpAward): ExpShare[] | undefined => {
    const party = this.byCharacter.get(award.characterId);
    this.active(party, award.characterId);
    const s = this.settings().exp;
    if (!s.enabled) return undefined;
    if (!s.sources.some((p) => award.source === p || award.source.startsWith(`${p}:`))) {
      return undefined;
    }
    const here = this.online.get(award.characterId);
    if (!party || !here) return undefined;
    const level = this.levelOf(award.characterId);
    const sharing = [...party.members.keys()]
      .filter((id) => {
        const p = this.online.get(id);
        return (
          p && p.spaceId === here.spaceId && Math.abs(this.levelOf(id) - level) <= s.levelRange
        );
      })
      .sort(byId);
    if (sharing.length < 2) return undefined;
    const total = Math.floor(
      award.amount * (1 + (s.bonusPercentPerMember / 100) * (sharing.length - 1)),
    );
    const each = Math.floor(total / sharing.length);
    const rest = total - each * sharing.length;
    return sharing.map((characterId) => ({
      characterId,
      amount: each + (characterId === award.characterId ? rest : 0),
    }));
  };

  /**
   * loot's ownership rule: the top damage dealer's party owns the drops for a few seconds
   * as the party's loot rule says. A dealer with no party passes to loot's own rule.
   */
  owners = (credit: Credit, _drop: DropInfo): number[] | undefined => {
    if (credit.top === undefined) return undefined;
    const party = this.byCharacter.get(credit.top);
    if (!party) return undefined;
    const onMap = [...party.members.keys()]
      .filter((id) => this.online.get(id)?.spaceId === credit.spaceId)
      .sort(byId);
    if (onMap.length === 0) return [credit.top];
    switch (party.lootRule) {
      case 'free':
        return [];
      case 'leader':
        return onMap.includes(party.leader) ? [party.leader] : onMap;
      case 'round-robin':
        return [onMap[party.turn++ % onMap.length]!];
      default:
        return onMap;
    }
  };

  /**
   * loot's gold rule (owner, party-sharing): picked up gold is split among the party
   * members on the map, the picker taking a bigger share. loot makes the shares whole
   * (rounded down, the rest to the picker).
   */
  goldShare = (pick: {
    characterId: number;
    amount: number;
    spaceId: string;
  }): { characterId: number; amount: number }[] | undefined => {
    const s = this.settings().gold;
    if (!s.enabled) return undefined;
    const party = this.byCharacter.get(pick.characterId);
    if (!party) return undefined;
    const sharing = [...party.members.keys()]
      .filter((id) => id === pick.characterId || this.online.get(id)?.spaceId === pick.spaceId)
      .sort(byId);
    if (sharing.length < 2) return undefined;
    const weight = 1 + s.pickerBonusPercent / 100;
    const unit = pick.amount / (sharing.length - 1 + weight);
    return sharing.map((characterId) => ({
      characterId,
      amount: characterId === pick.characterId ? unit * weight : unit,
    }));
  };

  // ---------------------------------------------------------------- the world coming and going

  /** A member did something: the offline rules' handover goes to the most recently active. */
  private active(party: Party | undefined, characterId: number): void {
    const m = party?.members.get(characterId);
    if (m) m.activeAt = Date.now();
  }

  /** A character arrived in a map space (entering the world, a portal). */
  arrived(characterId: number, entity: EntityId | undefined, spaceId: string, mapId: number): void {
    if (entity === undefined) return;
    this.online.set(characterId, { entity, spaceId, mapId });
    const party = this.byCharacter.get(characterId);
    if (!party) return;
    this.active(party, characterId);
    const m = party.members.get(characterId)!;
    if (m.offlineSince !== null) {
      m.offlineSince = null;
      this.writeAway('member back', characterId, null);
    }
    this.push(party);
  }

  /**
   * The character's client is in the world: its party window gets the state at once, and a
   * member the offline rules took out while it was away hears so now (design 2.14.4).
   */
  entered(characterId: number): void {
    const party = this.byCharacter.get(characterId);
    if (party) this.sendState(party, characterId);
    this.quietly('a note on entering', this.deliverNotes(characterId));
  }

  private async deliverNotes(characterId: number): Promise<void> {
    if (!this.connection(characterId)) return;
    const notes = await this.ctx.db.query<Row>(
      'DELETE FROM parties_notes WHERE character_id = $1 RETURNING message_key',
      [characterId],
    );
    for (const n of notes) this.notice([characterId], String(n.message_key), {});
  }

  /** The character left the world: it stays a member, away, until the offline rules say. */
  left(characterId: number): void {
    this.online.delete(characterId);
    for (const [id, i] of this.invites) if (i.to === characterId) this.invites.delete(id);
    const party = this.byCharacter.get(characterId);
    if (!party) return;
    const m = party.members.get(characterId)!;
    const now = Date.now();
    m.offlineSince = now;
    this.writeAway('member away', characterId, now);
    this.push(party);
  }

  renamed(characterId: number, name: string): void {
    const k = this.known.get(characterId);
    if (k) k.name = name;
  }

  /**
   * A purged character leaves its party and its log lines and notes go (design 2.26.7). A
   * party memory does not hold (written behind this server) is mended in the tables alone:
   * the lead passes to its longest member, and one left with fewer than two ends.
   */
  async purged(characterId: number): Promise<void> {
    await this.serial(async () => {
      const party = this.byCharacter.get(characterId);
      if (party) await this.remove(party, characterId, 'left');
      // Whatever is left of it in the tables (the log names it too).
      await this.ctx.db.transaction(async (tx) => {
        const named = await tx.query<Row>(
          `SELECT party_id AS id FROM parties_members WHERE character_id = $1
           UNION SELECT id FROM parties_defs WHERE leader_character_id = $1`,
          [characterId],
        );
        await tx.query('DELETE FROM parties_members WHERE character_id = $1', [characterId]);
        for (const r of named) {
          const partyId = num(r.id);
          const rest = await tx.query<Row>(
            'SELECT character_id FROM parties_members WHERE party_id = $1 ORDER BY joined_at, character_id',
            [partyId],
          );
          if (rest.length < 2) {
            await tx.query('DELETE FROM parties_defs WHERE id = $1', [partyId]);
            continue;
          }
          const next = num(rest[0]!.character_id);
          const led = await tx.query(
            'UPDATE parties_defs SET leader_character_id = $2 WHERE id = $1 AND leader_character_id = $3 RETURNING id',
            [partyId, next, characterId],
          );
          if (led.length > 0) {
            await tx.query(
              `UPDATE parties_members SET role = CASE WHEN character_id = $2 THEN 'leader' ELSE 'member' END
                WHERE party_id = $1`,
              [partyId, next],
            );
          }
        }
        await tx.query('DELETE FROM parties_log WHERE character_id = $1', [characterId]);
        await tx.query('UPDATE parties_log SET other_id = NULL WHERE other_id = $1', [characterId]);
        await tx.query('DELETE FROM parties_notes WHERE character_id = $1', [characterId]);
      });
    });
    this.known.delete(characterId);
  }

  // ---------------------------------------------------------------- actions

  /** Invites a player, by name, to the inviter's party (made when the first one accepts). */
  invite(from: number, name: string): Promise<void> {
    return this.serial(async () => {
      const target = await this.chars().service.findByName(name);
      if (!target) throw new PartyFailure('not_found', { name });
      // A test play's character (B4.8b) finds nobody: live players are not in its world,
      // and a party with one would carry its chat and roster across.
      if (await this.chars().service.isTest(from)) throw new PartyFailure('not_found', { name });
      if (target.id === from) throw new PartyFailure('self');
      const params = { name: target.name };
      await this.learn(target.id);
      if (!this.online.has(target.id)) throw new PartyFailure('offline', params);
      this.allowed(from, target.id, params);
      if (this.byCharacter.has(target.id)) throw new PartyFailure('in_party', params);
      const party = this.byCharacter.get(from);
      this.mayInvite(party, from);
      const now = Date.now();
      for (const i of this.invites.values()) {
        if (i.from === from && i.to === target.id && i.expiresAt > now) {
          throw new PartyFailure('already_invited', params);
        }
      }
      await this.learn(from);
      const seconds = this.settings().inviteSeconds;
      const invite = {
        id: this.nextInvite++,
        from,
        to: target.id,
        expiresAt: now + seconds * 1000,
      };
      this.invites.set(invite.id, invite);
      this.sendTo(target.id, invitedMessage, { id: invite.id, from: this.nameOf(from), seconds });
      this.notice([from], 'parties.notice.invited', params);
    });
  }

  /** The guard (friends' block list) and the other modules' checks. */
  private allowed(from: number, to: number, params: Record<string, string | number>): void {
    // The other modules' checks first, so a refusal that names its reason (the other side)
    // is told as that and not as a block.
    for (const check of this.checks.values()) {
      const refusal = check(from, to);
      if (refusal) throw new PartyFailure(refusal, params);
    }
    if (!this.chars().guards.check(from, to, 'party.invite')) {
      throw new PartyFailure('blocked', params);
    }
  }

  private mayInvite(party: Party | undefined, from: number): void {
    if (!party) return;
    if (party.leader !== from && !this.settings().membersCanInvite) {
      throw new PartyFailure('not_leader');
    }
    if (party.members.size >= this.settings().maxMembers) throw new PartyFailure('full');
  }

  accept(to: number, inviteId: number): Promise<void> {
    return this.serial(async () => {
      const invite = this.invites.get(inviteId);
      // Someone else's invite is not this player's to end.
      if (!invite || invite.to !== to) throw new PartyFailure('invite_gone');
      this.invites.delete(inviteId);
      if (invite.expiresAt <= Date.now()) throw new PartyFailure('invite_gone');
      if (this.byCharacter.has(to)) throw new PartyFailure('in_party', { name: this.nameOf(to) });
      const from = invite.from;
      if (!this.online.has(from))
        throw new PartyFailure('inviter_away', { name: this.nameOf(from) });
      // The inviter may have joined another party, or the rules changed, since.
      this.allowed(from, to, { name: this.nameOf(from) });
      const party = this.byCharacter.get(from);
      this.mayInvite(party, from);
      // Both names for the window (a hot reload since the invite keeps them too).
      await this.learn(from);
      await this.learn(to);
      if (party) await this.add(party, to);
      else await this.create(from, to);
    });
  }

  decline(to: number, inviteId: number): Promise<void> {
    return this.serial(async () => {
      const invite = this.invites.get(inviteId);
      if (!invite || invite.to !== to) throw new PartyFailure('invite_gone');
      this.invites.delete(inviteId);
      this.notice([invite.from], 'parties.notice.declined', { name: this.nameOf(to) });
    });
  }

  leave(characterId: number): Promise<void> {
    return this.serial(async () => {
      const party = this.byCharacter.get(characterId);
      if (!party) throw new PartyFailure('no_party');
      await this.remove(party, characterId, 'left');
    });
  }

  kick(leader: number, target: number): Promise<void> {
    return this.serial(async () => {
      const party = this.leading(leader);
      if (target === leader) throw new PartyFailure('self');
      if (!party.members.has(target)) throw new PartyFailure('not_member');
      await this.remove(party, target, 'kicked');
    });
  }

  passLead(leader: number, target: number): Promise<void> {
    return this.serial(async () => {
      const party = this.leading(leader);
      if (target === leader) throw new PartyFailure('self');
      if (!party.members.has(target)) throw new PartyFailure('not_member');
      if (!this.online.has(target)) throw new PartyFailure('not_online');
      await this.makeLeader(party, target);
    });
  }

  disband(leader: number): Promise<void> {
    return this.serial(async () => {
      const party = this.leading(leader);
      await this.remove(party, leader, 'disbanded');
    });
  }

  setLootRule(leader: number, rule: string): Promise<void> {
    return this.serial(async () => {
      const party = this.leading(leader);
      if (!(LOOT_RULES as readonly string[]).includes(rule)) throw new PartyFailure('bad_rule');
      party.lootRule = rule as LootRule;
      party.turn = 0;
      await this.ctx.db.query('UPDATE parties_defs SET loot_rule = $2 WHERE id = $1', [
        party.id,
        rule,
      ]);
      this.notice([...party.members.keys()], 'parties.notice.loot_rule', {
        rule: `parties.loot.${rule}`,
      });
      this.push(party);
    });
  }

  private leading(characterId: number): Party {
    const party = this.byCharacter.get(characterId);
    if (!party) throw new PartyFailure('no_party');
    if (party.leader !== characterId) throw new PartyFailure('not_leader');
    return party;
  }

  // ---------------------------------------------------------------- changes (one transaction each)

  private async create(leader: number, other: number): Promise<void> {
    const now = Date.now();
    let id: number;
    try {
      id = await this.ctx.db.transaction(async (tx) => {
        const [d] = await tx.query<Row>(
          'INSERT INTO parties_defs (leader_character_id, loot_rule) VALUES ($1, $2) RETURNING id',
          [leader, this.settings().defaultLootRule],
        );
        const partyId = num(d!.id);
        await tx.query(
          `INSERT INTO parties_members (party_id, character_id, role) VALUES ($1, $2, 'leader'), ($1, $3, 'member')`,
          [partyId, leader, other],
        );
        await this.log(tx, partyId, 'created', leader);
        await this.log(tx, partyId, 'joined', other, leader);
        return partyId;
      });
    } catch (err) {
      throw this.unique(err, other);
    }
    const party: Party = {
      id,
      leader,
      name: '',
      lootRule: this.settings().defaultLootRule,
      members: new Map(),
      turn: 0,
    };
    for (const characterId of [leader, other]) {
      party.members.set(characterId, this.newMember(characterId, now));
      this.byCharacter.set(characterId, party);
    }
    this.parties.set(id, party);
    for (const characterId of [leader, other]) this.joined(party, characterId);
    this.notice([leader], 'parties.notice.joined', { name: this.nameOf(other) });
    this.notice([other], 'parties.notice.joined', { name: this.nameOf(leader) });
    this.push(party, true);
  }

  private async add(party: Party, characterId: number): Promise<void> {
    try {
      await this.ctx.db.transaction(async (tx) => {
        await tx.query(`INSERT INTO parties_members (party_id, character_id) VALUES ($1, $2)`, [
          party.id,
          characterId,
        ]);
        await tx.query('UPDATE parties_defs SET last_active_at = now() WHERE id = $1', [party.id]);
        await this.log(tx, party.id, 'joined', characterId, party.leader);
      });
    } catch (err) {
      throw this.unique(err, characterId);
    }
    const others = [...party.members.keys()];
    party.members.set(characterId, this.newMember(characterId, Date.now()));
    this.byCharacter.set(characterId, party);
    this.joined(party, characterId);
    this.notice(others, 'parties.notice.joined', { name: this.nameOf(characterId) });
    this.push(party, true);
  }

  /**
   * A member that just joined. One that left the world while its join was being written
   * (`left` found no party yet) is away from now, in memory and in the table, so the offline
   * rules count for it.
   */
  private newMember(characterId: number, now: number): Member {
    const away = !this.online.has(characterId);
    if (away) {
      this.quietly(
        'member away',
        this.ctx.db.query('UPDATE parties_members SET offline_since = $2 WHERE character_id = $1', [
          characterId,
          new Date(now),
        ]),
      );
    }
    return { characterId, joinedAt: now, offlineSince: away ? now : null, activeAt: now };
  }

  /** The database says a character is in a party already (a second server, a race). */
  private unique(err: unknown, characterId: number): unknown {
    return (err as { code?: string }).code === '23505'
      ? new PartyFailure('in_party', { name: this.nameOf(characterId) })
      : err;
  }

  private joined(party: Party, characterId: number): void {
    this.ctx.events.emit(standardEvents.partyJoined, {
      characterId,
      entity: this.online.get(characterId)?.entity,
      partyId: party.id,
    });
  }

  /**
   * Takes a member out. The party ends when fewer than two would be left (everyone else
   * hears `disbanded`); else, if the leader went, the lead passes to the member who has
   * been in longest (one in the world first).
   */
  private async remove(
    party: Party,
    characterId: number,
    reason: 'left' | 'kicked' | 'disbanded',
    note?: string,
  ): Promise<void> {
    const ending = reason === 'disbanded' || party.members.size - 1 < 2;
    const successor =
      !ending && party.leader === characterId ? this.successor(party, characterId) : undefined;
    await this.ctx.db.transaction(async (tx) => {
      // What the member hears on its next login (an away member taken out).
      if (note) {
        await tx.query(
          `INSERT INTO parties_notes (character_id, message_key) VALUES ($1, $2)
           ON CONFLICT (character_id) DO UPDATE SET message_key = EXCLUDED.message_key, at = now()`,
          [characterId, note],
        );
      }
      if (ending) {
        await this.log(tx, party.id, reason, characterId);
        await tx.query('DELETE FROM parties_defs WHERE id = $1', [party.id]);
        return;
      }
      await tx.query('DELETE FROM parties_members WHERE character_id = $1', [characterId]);
      await this.log(tx, party.id, reason, characterId, party.leader);
      if (successor !== undefined) await this.saveLeader(tx, party, successor);
      await tx.query('UPDATE parties_defs SET last_active_at = now() WHERE id = $1', [party.id]);
    });
    // The one who went is told first.
    const all = [characterId, ...[...party.members.keys()].filter((id) => id !== characterId)];
    if (ending) {
      for (const id of all) this.byCharacter.delete(id);
      this.parties.delete(party.id);
      this.lastSent.delete(party.id);
      for (const id of all) {
        const why = id === characterId && reason !== 'disbanded' ? reason : 'disbanded';
        this.ctx.events.emit(standardEvents.partyLeft, {
          characterId: id,
          entity: this.online.get(id)?.entity,
          partyId: party.id,
          reason: why,
        });
        this.sendEmpty(id);
        if (reason === 'kicked' && id === characterId) {
          this.notice([id], 'parties.notice.you_kicked', {});
        } else {
          this.notice([id], 'parties.notice.disbanded', {});
        }
      }
      this.ctx.events.emit(standardEvents.partyDisbanded, { partyId: party.id, members: all });
      return;
    }
    const previous = party.leader;
    party.members.delete(characterId);
    this.byCharacter.delete(characterId);
    this.ctx.events.emit(standardEvents.partyLeft, {
      characterId,
      entity: this.online.get(characterId)?.entity,
      partyId: party.id,
      reason: reason as 'left' | 'kicked',
    });
    this.sendEmpty(characterId);
    const rest = [...party.members.keys()];
    if (reason === 'kicked') {
      this.notice([characterId], 'parties.notice.you_kicked', {});
      this.notice(rest, 'parties.notice.kicked', { name: this.nameOf(characterId) });
    } else {
      this.notice(rest, 'parties.notice.left', { name: this.nameOf(characterId) });
    }
    if (successor !== undefined) this.leaderChanged(party, successor, previous);
    this.push(party, true);
  }

  /**
   * Who takes the lead: a member in the world first; of those the longest member (a leader
   * who leaves), or the most recently active one (the offline rules, design 2.14.4).
   */
  private successor(
    party: Party,
    excluding: number,
    by: 'longest' | 'active' = 'longest',
  ): number | undefined {
    const rest = [...party.members.values()].filter((m) => m.characterId !== excluding);
    rest.sort(
      (a, b) =>
        Number(this.online.has(b.characterId)) - Number(this.online.has(a.characterId)) ||
        (by === 'active' ? b.activeAt - a.activeAt : 0) ||
        a.joinedAt - b.joinedAt ||
        a.characterId - b.characterId,
    );
    return rest[0]?.characterId;
  }

  private async saveLeader(tx: Queryable, party: Party, to: number): Promise<void> {
    await tx.query('UPDATE parties_defs SET leader_character_id = $2 WHERE id = $1', [
      party.id,
      to,
    ]);
    await tx.query(
      `UPDATE parties_members SET role = CASE WHEN character_id = $2 THEN 'leader' ELSE 'member' END
        WHERE party_id = $1`,
      [party.id, to],
    );
    await this.log(tx, party.id, 'lead', to, party.leader);
  }

  private async makeLeader(party: Party, to: number): Promise<void> {
    await this.ctx.db.transaction((tx) => this.saveLeader(tx, party, to));
    const previous = party.leader;
    this.leaderChanged(party, to, previous);
    this.push(party, true);
  }

  private leaderChanged(party: Party, to: number, previous: number): void {
    party.leader = to;
    this.notice([...party.members.keys()], 'parties.notice.lead', { name: this.nameOf(to) });
    this.ctx.events.emit(standardEvents.partyLeaderChanged, {
      partyId: party.id,
      leaderCharacterId: to,
      previousCharacterId: previous,
    });
  }

  private log(
    tx: Queryable,
    partyId: number,
    kind: string,
    characterId: number,
    other?: number,
  ): Promise<unknown> {
    return tx.query(
      'INSERT INTO parties_log (party_id, kind, character_id, other_id) VALUES ($1, $2, $3, $4)',
      [partyId, kind, characterId, other ?? null],
    );
  }

  // ---------------------------------------------------------------- offline rules

  /**
   * The offline rules (design 2.14.4), checked every minute: a leader away past
   * `leaderMinutes` passes the lead to the most recently active member in the world, and a
   * member away past `memberMinutes` leaves, with a note on its next login. Expired invites
   * go too. `now` is for tests.
   */
  sweep(now = Date.now()): Promise<void> {
    return this.serial(async () => {
      this.expireInvites(now);
      const o = this.settings().offline;
      for (const party of [...this.parties.values()]) {
        if (!this.parties.has(party.id)) continue;
        const lead = party.members.get(party.leader);
        if (o.leaderMinutes > 0 && lead?.offlineSince != null) {
          if (now - lead.offlineSince >= o.leaderMinutes * 60_000) {
            const next = this.successor(party, party.leader, 'active');
            if (next !== undefined && this.online.has(next)) await this.makeLeader(party, next);
          }
        }
        if (o.memberMinutes <= 0) continue;
        for (const m of [...party.members.values()]) {
          if (!this.parties.has(party.id)) break;
          if (m.offlineSince !== null && now - m.offlineSince >= o.memberMinutes * 60_000) {
            await this.remove(party, m.characterId, 'left', 'parties.notice.removed_away');
          }
        }
      }
    });
  }

  private expireInvites(now: number): void {
    for (const [id, i] of this.invites) {
      if (i.expiresAt > now) continue;
      this.invites.delete(id);
      this.sendTo(i.to, inviteGoneMessage, { id });
    }
  }

  // ---------------------------------------------------------------- telling members

  /** Sends changed states (HP, level, map) to the members in the world: every refresh. */
  flush(): void {
    this.expireInvites(Date.now());
    for (const party of this.parties.values()) this.push(party);
  }

  private view(party: Party): PartyStateView {
    const chars = this.chars();
    const members: PartyMemberView[] = [...party.members.values()].map((m) => {
      const here = this.online.get(m.characterId);
      const k = this.known.get(m.characterId);
      let hp = k?.hp ?? 100;
      if (here) {
        const line = this.hpLine(m.characterId);
        if (line && line.max > 0) {
          hp = Math.max(0, Math.min(100, Math.round((line.value / line.max) * 100)));
          if (line.value > 0 && hp === 0) hp = 1;
          if (k) k.hp = hp;
        }
      }
      return {
        id: m.characterId,
        name: this.nameOf(m.characterId),
        level: Math.min(65535, this.levelOf(m.characterId)),
        job: chars.stats.ifLoaded(m.characterId)?.jobId ?? k?.job ?? 0,
        mapId: here?.mapId ?? 0,
        hp,
        online: here !== undefined,
        leader: m.characterId === party.leader,
        entity: here?.entity ?? 0,
      };
    });
    return { id: party.id, lootRule: party.lootRule, max: this.settings().maxMembers, members };
  }

  private hpLine(characterId: number): { value: number; max: number } | undefined {
    try {
      return this.chars()
        .stats.lines(characterId)
        .find((l) => l.key === 'hp');
    } catch {
      // Stat definitions that do not compile yet: the bar waits for a good version.
      return undefined;
    }
  }

  /** Sends the party's state to its members in the world, when it changed (or `force`). */
  private push(party: Party, force = false): void {
    if (![...party.members.keys()].some((id) => this.online.has(id))) return;
    const view = this.view(party);
    const key = JSON.stringify(view);
    if (!force && this.lastSent.get(party.id) === key) return;
    this.lastSent.set(party.id, key);
    for (const id of party.members.keys()) this.sendTo(id, stateMessage, view);
  }

  private sendState(party: Party, characterId: number): void {
    this.sendTo(characterId, stateMessage, this.view(party));
  }

  private sendEmpty(characterId: number): void {
    this.sendTo(characterId, stateMessage, { id: 0, lootRule: '', max: 0, members: [] });
  }

  /** News for some characters: a string key and its parameters. */
  notice(
    to: readonly number[],
    messageKey: string,
    params: Record<string, string | number>,
    refused = false,
  ): void {
    for (const id of to)
      this.sendTo(id, noticeMessage, { messageKey, refused, params: wire(params) });
  }

  /** Runs a player's action and tells the player why it was refused. */
  async handle(characterId: number, action: () => Promise<void>): Promise<void> {
    this.active(this.byCharacter.get(characterId), characterId);
    try {
      await action();
    } catch (err) {
      if (err instanceof PartyFailure) {
        this.notice([characterId], err.key, err.params, true);
        return;
      }
      this.ctx.log.error('a party action failed', { characterId, err: String(err) });
      this.notice([characterId], 'parties.error.failed', {}, true);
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

  /** The writes of one member's away time, one after another, so the last one stays. */
  private awayWrites = new Map<number, Promise<unknown>>();

  private writeAway(what: string, characterId: number, since: number | null): void {
    const run = (this.awayWrites.get(characterId) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() =>
        this.ctx.db.query('UPDATE parties_members SET offline_since = $2 WHERE character_id = $1', [
          characterId,
          since === null ? null : new Date(since),
        ]),
      );
    this.awayWrites.set(characterId, run);
    this.quietly(what, run);
    void run
      .catch(() => undefined)
      .finally(() => {
        if (this.awayWrites.get(characterId) === run) this.awayWrites.delete(characterId);
      });
  }

  private quietly(what: string, p: Promise<unknown>): void {
    p.catch((err: unknown) => this.ctx.log.warn(`parties: ${what} failed`, { err: String(err) }));
  }
}
