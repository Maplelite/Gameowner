import { standardEvents, type EntityId, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { PortalRow, WorldApi } from '@mmorpg/module-core-world';
import { factionDefs, factionMarks, SHARED, type FactionRow } from './content.js';
import { FactionFailure } from './errors.js';
import { sidesMessage, tagMessage, type SideView } from './messages.js';
import type { FactionSettings } from './settings.js';

/** What a choice gave: the side, and the welcome gift when it is the smaller one. */
export interface Chosen {
  factionId: number;
  gift: { gold: number } | null;
}

/** Where a character in the world stands. */
interface Place {
  mapId: number;
  entity: EntityId;
}

/** What a hot reload hands over: who is in the world, and where. */
export interface FactionsState {
  where: [number, Place][];
}

/** The marks of one content version, by place. */
interface MarkIndex {
  version: number;
  sides: Map<string, number>;
}

/**
 * Sides (design 2.13, 11; owner, faction-separation). A character's side is set once and
 * kept in `factions_members`; every side is in memory, so the rules below answer at once
 * (a portal, a mail, a chat line) for characters in the world or not.
 */
export class FactionService {
  private readonly sides = new Map<number, number>();
  /** Characters in the world, by side: the `faction` group. */
  private readonly online = new Map<number, Set<number>>();
  private readonly where = new Map<number, Place>();
  /** Per connection: the side last sent for each body in view. */
  private readonly sent = new Map<string, Map<EntityId, number>>();
  private marks: MarkIndex | undefined;

  constructor(
    private readonly ctx: ModuleContext,
    private readonly settings: () => FactionSettings,
  ) {}

  /**
   * A game's own values for some settings, written by its content seed (the opening sets the
   * side choice to level 7 with its Block 0, 19 November); only the keys given change.
   */
  async seedSettings(values: Partial<FactionSettings>): Promise<void> {
    await this.ctx.settings.set(values);
  }

  private chars(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  private world(): WorldApi {
    return this.ctx.modules.api<WorldApi>('core-world')!;
  }

  /** Reads every character's side. */
  async load(): Promise<void> {
    const rows = await this.ctx.db.query<{ character_id: string; faction_id: number }>(
      'SELECT character_id, faction_id FROM factions_members',
    );
    this.sides.clear();
    for (const r of rows) this.sides.set(Number(r.character_id), r.faction_id);
    // Characters in the world (a reload kept them) join their side's group.
    this.online.clear();
    for (const id of this.where.keys()) {
      const side = this.sides.get(id);
      if (side !== undefined) this.join(id, side);
    }
  }

  /** Who is in the world and where, for a hot reload. */
  serialize(): FactionsState {
    return { where: [...this.where] };
  }

  /** Takes over a reload's state; `load` then rebuilds the groups from it. */
  takeOver(state: FactionsState): void {
    this.where.clear();
    for (const [id, place] of state.where) this.where.set(id, place);
  }

  // ---------------------------------------------------------------- reading

  /** A character's side, or null for none. */
  sideOf(characterId: number): number | null {
    return this.sides.get(characterId) ?? null;
  }

  /** The sides of the game, from the published content. */
  defs(): FactionRow[] {
    return [...this.ctx.content.snapshot().all(factionDefs).values()];
  }

  def(id: number): FactionRow | undefined {
    return this.ctx.content.snapshot().get(factionDefs, id);
  }

  /** The side a map or a portal is marked with (0: shared land), or undefined for no mark. */
  markOf(kind: 'map' | 'portal', target: number): number | undefined {
    const snapshot = this.ctx.content.snapshot();
    if (this.marks?.version !== snapshot.versionId) {
      this.marks = {
        version: snapshot.versionId,
        sides: new Map(
          [...snapshot.all(factionMarks).values()].map((m) => [`${m.kind}:${m.target}`, m.side]),
        ),
      };
    }
    return this.marks.sides.get(`${kind}:${target}`);
  }

  /** Whether a character with this side (null: none) fits a mark. */
  private static fits(mark: number, side: number | null): boolean {
    return mark === SHARED ? side !== null : side === mark;
  }

  /** The map a character stands on now, or undefined when it is not in the world. */
  mapOf(characterId: number): number | undefined {
    return this.where.get(characterId)?.mapId;
  }

  /** Whether the character stands on shared land (a map marked 0). */
  inSharedLand(characterId: number): boolean {
    const mapId = this.mapOf(characterId);
    return mapId !== undefined && this.markOf('map', mapId) === SHARED;
  }

  /**
   * Why a character may not use a portal, or undefined to allow: the portal's own mark and
   * the target map's mark must both fit. The reason is `factions.side_barred` (another side's land)
   * or `factions.side_needed` (no side yet, and the place wants one).
   */
  entryRefusal(
    characterId: number | undefined,
    portal: PortalRow,
    targetMap: number,
  ): string | undefined {
    if (characterId === undefined) return undefined;
    const side = this.sideOf(characterId);
    for (const mark of [this.markOf('portal', portal.id), this.markOf('map', targetMap)]) {
      if (mark === undefined || FactionService.fits(mark, side)) continue;
      return side === null ? 'factions.side_needed' : 'factions.side_barred';
    }
    return undefined;
  }

  /**
   * The map a character returns to: its side's capital, from any marked map (a kingdom's
   * or shared land). Undefined passes to the map's own return map (owner, W6: no camps as
   * towns, return scrolls and respawn go to the capital).
   */
  capitalFor(characterId: number | undefined, mapId: number): number | undefined {
    if (characterId === undefined) return undefined;
    const side = this.sideOf(characterId);
    if (side === null || this.markOf('map', mapId) === undefined) return undefined;
    return this.def(side)?.capital_map ?? undefined;
  }

  /**
   * Whether two characters may do a thing together (a guard of `kind`): the same side may,
   * and so may two with none. Across sides only the kinds that are not separated, and the
   * ones that mix in shared land when both stand there. Mail and trade never cross.
   */
  allows(a: number, b: number, kind: string): boolean {
    if (this.sideOf(a) === this.sideOf(b)) return true;
    const s = this.settings();
    if (!s.separated.includes(kind)) return true;
    return s.sharedLandMixes.includes(kind) && this.inSharedLand(a) && this.inSharedLand(b);
  }

  /** The `faction` group of a character: whoever of its side is in the world. */
  groupOf(characterId: number): { id: string; members: number[] } | undefined {
    const side = this.sideOf(characterId);
    if (side === null) return undefined;
    return { id: String(side), members: [...(this.online.get(side) ?? [])] };
  }

  // ---------------------------------------------------------------- the choice

  /** How many characters of each side played within the window (the welcome gift's count). */
  private async active(days: number): Promise<Map<number, number>> {
    const rows = await this.ctx.db.query<{ faction_id: number; n: number }>(
      `SELECT faction_id, count(*)::int AS n FROM factions_members
       WHERE last_seen > now() - make_interval(days => $1) GROUP BY faction_id`,
      [days],
    );
    return new Map(rows.map((r) => [r.faction_id, r.n]));
  }

  /**
   * Sets a character's side, once. Refused when the side does not exist, the level is too
   * low (`minLevel`) or the character has a side already (the database holds that rule, so
   * two choices at once give one side). A side at least `gapPercent` smaller than the
   * biggest one gives the character a welcome gift (owner, W7).
   */
  async choose(characterId: number, factionId: number): Promise<Chosen> {
    const s = this.settings();
    if (!this.def(factionId)) throw new FactionFailure('unknown_faction');
    if (this.sides.has(characterId)) throw new FactionFailure('already_chosen');
    let level: number;
    try {
      level = (await this.chars().progress.progress(characterId)).level;
    } catch {
      throw new FactionFailure('not_found');
    }
    if (level < s.minLevel) throw new FactionFailure('level_too_low', { level: s.minLevel });
    const counts = await this.active(s.smallerSide.playedDays);
    const [row] = await this.ctx.db.query<{ character_id: string }>(
      `INSERT INTO factions_members (character_id, faction_id) VALUES ($1, $2)
       ON CONFLICT (character_id) DO NOTHING RETURNING character_id`,
      [characterId, factionId],
    );
    if (!row) throw new FactionFailure('already_chosen');
    this.sides.set(characterId, factionId);
    if (this.where.has(characterId)) this.join(characterId, factionId);
    this.ctx.events.emit(standardEvents.factionChanged, {
      characterId,
      factionId,
      previousFactionId: null,
    });
    const mine = counts.get(factionId) ?? 0;
    let largest = 0;
    for (const def of this.defs()) {
      if (def.id !== factionId) largest = Math.max(largest, counts.get(def.id) ?? 0);
    }
    const smaller = largest > 0 && mine <= largest * (1 - s.smallerSide.gapPercent / 100);
    const gift = smaller ? await this.welcome(characterId) : null;
    return { factionId, gift };
  }

  /** The smaller side's gift: gold, then the effects. A failure is logged; the side stands. */
  private async welcome(characterId: number): Promise<{ gold: number }> {
    const { gold, effects } = this.settings().smallerSide;
    let given = 0;
    try {
      if (gold > 0) {
        await this.chars().gold.change(characterId, gold, 'factions.welcome');
        given = gold;
      }
      const entity = this.where.get(characterId)?.entity;
      if (effects.length > 0 && entity !== undefined) {
        await this.ctx.effects.run(effects, {
          source: null,
          target: entity,
          data: { characterId },
        });
      }
    } catch (err) {
      this.ctx.log.warn('the welcome gift failed', { characterId, err: String(err) });
    }
    return { gold: given };
  }

  // ---------------------------------------------------------------- who is in the world

  private join(characterId: number, side: number): void {
    let set = this.online.get(side);
    if (!set) this.online.set(side, (set = new Set()));
    set.add(characterId);
  }

  private touch(characterId: number): void {
    if (!this.sides.has(characterId)) return;
    this.ctx.db
      .query('UPDATE factions_members SET last_seen = now() WHERE character_id = $1', [characterId])
      .catch((err: unknown) => this.ctx.log.warn('last_seen failed', { err: String(err) }));
  }

  /** A body is on a map (entering the world, a portal). */
  arrived(characterId: number, entity: EntityId, mapId: number): void {
    const first = !this.where.has(characterId);
    this.where.set(characterId, { mapId, entity });
    const side = this.sides.get(characterId);
    if (side !== undefined) this.join(characterId, side);
    if (first) this.touch(characterId);
  }

  left(characterId: number): void {
    this.where.delete(characterId);
    const side = this.sides.get(characterId);
    if (side !== undefined) this.online.get(side)?.delete(characterId);
    this.touch(characterId);
  }

  /** A deleted character: its side goes, and it counts for nothing. */
  async purged(characterId: number): Promise<void> {
    this.left(characterId);
    this.sides.delete(characterId);
    await this.ctx.db.query('DELETE FROM factions_members WHERE character_id = $1', [characterId]);
  }

  // ---------------------------------------------------------------- the client

  private sidesView(): SideView[] {
    return this.defs().map((d) => ({ id: d.id, name: d.name, color: d.color, emblem: d.emblem }));
  }

  /** Tells one connection the sides (as a character enters). */
  sendSides(connectionId: string): void {
    this.ctx.connections
      .list()
      .find((c) => c.id === connectionId)
      ?.send(sidesMessage, { sides: this.sidesView() });
  }

  /** Tells everyone in the world the sides again (new content). */
  broadcastSides(): void {
    const sides = this.sidesView();
    for (const c of this.ctx.connections.list()) if (c.view) c.send(sidesMessage, { sides });
  }

  /** Sends each client the side of the bodies it lacks (the replicate phase). */
  replicate(): void {
    const world = this.world();
    for (const conn of this.ctx.connections.list()) {
      if (!conn.view) continue;
      let sent = this.sent.get(conn.id);
      if (!sent) this.sent.set(conn.id, (sent = new Map()));
      const visible = new Set(this.ctx.interest.visibleTo(conn.id));
      visible.add(conn.view.entity);
      for (const entity of visible) {
        const id = world.characterOf(entity);
        if (id === undefined) continue;
        const faction = this.sides.get(id) ?? 0;
        if ((sent.get(entity) ?? 0) === faction) continue;
        conn.send(tagMessage, { entity, faction });
        sent.set(entity, faction);
      }
      for (const [entity, faction] of sent) {
        if (visible.has(entity)) continue;
        // A body that left view: its number may be a monster's next, so the tag goes.
        if (faction !== 0) conn.send(tagMessage, { entity, faction: 0 });
        sent.delete(entity);
      }
    }
  }

  forget(connectionId: string): void {
    this.sent.delete(connectionId);
  }

  /** What the command answers after a choice. */
  describe(chosen: Chosen): string {
    const key = this.def(chosen.factionId)?.name;
    const name = key ? this.ctx.strings.t(key) : String(chosen.factionId);
    const text = this.ctx.strings.t('factions.chosen', { faction: name });
    if (!chosen.gift) return text;
    return `${text} ${this.ctx.strings.t('factions.gift', { gold: chosen.gift.gold })}`;
  }
}
