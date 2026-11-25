/**
 * Registries characters owns so lower modules never import higher ones (design 2.9.5,
 * registry inversion): relations, groups and interaction guards. pvp, parties, guilds,
 * factions and friends register into them; combat, chat, trade and the rest only ask.
 * An empty registry gives the neutral answer.
 */

/** Who an actor is, as the registries see it. A summon or pet acts for its owner. */
export interface Actor {
  kind: 'player' | 'monster' | 'npc';
  /** Character id for players; entity id for monsters and NPCs. */
  id: number;
  /** The player a summon or pet belongs to: relations are decided for the owner. */
  owner?: Actor;
}

export type Relation = 'enemy' | 'friendly' | 'neutral';

/** Default relations by kind pair (design 2.13.2, all config). */
export interface DefaultRelations {
  playerPlayer: Relation;
  playerMonster: Relation;
  monsterMonster: Relation;
  npc: Relation;
}

export const DEFAULT_RELATIONS: DefaultRelations = {
  playerPlayer: 'friendly',
  playerMonster: 'enemy',
  monsterMonster: 'friendly',
  npc: 'neutral',
};

/** Unregisters what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

export class OrderedRegistry<T> {
  protected readonly entries: { name: string; value: T }[] = [];

  register(name: string, value: T): Unregister {
    if (this.entries.some((e) => e.name === name)) throw new Error(`${name} is already registered`);
    const entry = { name, value };
    this.entries.push(entry);
    return () => {
      const i = this.entries.indexOf(entry);
      if (i >= 0) this.entries.splice(i, 1);
    };
  }

  names(): string[] {
    return this.entries.map((e) => e.name);
  }

  find(name: string): T | undefined {
    return this.entries.find((e) => e.name === name)?.value;
  }
}

/** A relation provider answers for the pairs it knows (pvp: zones, factions) and passes. */
export type RelationProvider = (a: Actor, b: Actor) => Relation | undefined;

/**
 * `relations.get(a, b)`: enemy, friendly or neutral (design 2.13.2). Providers are asked in
 * the order they registered; the first answer wins. With none, the default rules apply.
 */
export class Relations extends OrderedRegistry<RelationProvider> {
  constructor(private readonly defaults: () => DefaultRelations = () => DEFAULT_RELATIONS) {
    super();
  }

  get(a: Actor, b: Actor): Relation {
    const x = a.owner ?? a;
    const y = b.owner ?? b;
    if (x.kind === y.kind && x.id === y.id) return 'friendly';
    for (const e of this.entries) {
      const answer = e.value(x, y);
      if (answer) return answer;
    }
    const d = this.defaults();
    if (x.kind === 'npc' || y.kind === 'npc') return d.npc;
    if (x.kind === 'player' && y.kind === 'player') return d.playerPlayer;
    if (x.kind === 'monster' && y.kind === 'monster') return d.monsterMonster;
    return d.playerMonster;
  }
}

export interface Group {
  /** Unique within its kind: a party or guild id. */
  id: string;
  /** Member character ids, online or not. */
  members: number[];
}

/** A group provider: parties registers `party`, guilds `guild`, factions `faction`. */
export interface GroupProvider {
  of(characterId: number): Group | undefined;
}

/**
 * `groups.of(character, kind)` (design 2.14.2 and 2.14.4): chat channels, party quests,
 * party buffs and dungeons read groups here. A kind no module provides has no groups.
 */
export class Groups extends OrderedRegistry<GroupProvider> {
  /** The kinds that exist, for chat's group channels. */
  kinds(): string[] {
    return this.names();
  }

  of(characterId: number, kind: string): Group | undefined {
    return this.find(kind)?.of(characterId);
  }

  /** Whether two characters share a group of this kind. */
  same(a: number, b: number, kind: string): boolean {
    const g = this.of(a, kind);
    return g !== undefined && g.members.includes(b);
  }
}

/** Interaction kinds the guards are asked about (design 2.14.3). Modules may add more. */
export type GuardKind = 'whisper' | 'party.invite' | 'trade' | 'mail' | 'guild.invite' | string;

/** A guard refuses an interaction from a to b by returning false (friends' block list). */
export type Guard = (from: number, to: number, kind: GuardKind) => boolean;

/** `guards.check(a, b, kind)`: every guard must allow it; with none, everything is allowed. */
export class Guards extends OrderedRegistry<Guard> {
  check(from: number, to: number, kind: GuardKind): boolean {
    return this.entries.every((e) => e.value(from, to, kind));
  }
}

/** A weapon provider names the weapon type a character has equipped (items fills it). */
export type WeaponProvider = (characterId: number) => string | undefined;

/**
 * `equipment.weapon(character)` (Review D29): the weapon type key a character holds, from
 * the first provider that answers. combat reads it for basic attacks and damage formulas
 * without depending on items; with no provider, everyone is bare-handed (undefined).
 */
export class Equipment extends OrderedRegistry<WeaponProvider> {
  weapon(characterId: number): string | undefined {
    for (const e of this.entries) {
      const key = e.value(characterId);
      if (key) return key;
    }
    return undefined;
  }
}
