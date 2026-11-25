import type { ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { CombatApi } from '@mmorpg/module-combat';
import type { WorldApi } from '@mmorpg/module-core-world';
import { travelRoutes, type TravelRoute } from './content.js';

/** A refusal to board, with the words for the player. */
export class TravelFailure extends Error {
  constructor(
    readonly key: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(key);
  }
}

/** A trip under way: who, which route, and when it arrives (ms since 1970). */
interface Trip {
  route: number;
  arriveAt: number;
}

/**
 * Boarding and arriving (owner, 19 November). A trip is kept in the database so a player who
 * signs out on the deck arrives once they are back and it is due.
 */
export class TravelService {
  private readonly trips = new Map<number, Trip>();

  constructor(
    private readonly ctx: ModuleContext,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  private chars = () => this.ctx.modules.api<CharactersApi>('characters')!;
  private world = () => this.ctx.modules.api<WorldApi>('core-world')!;
  private combat = () => this.ctx.modules.api<CombatApi>('combat')!;

  route(id: number): TravelRoute | undefined {
    return this.ctx.content.snapshot().get(travelRoutes, id);
  }

  /** Loads the trips under way (at start). */
  async load(): Promise<void> {
    const rows = await this.ctx.db.query<{ character_id: number; route: number; arrive_at: Date }>(
      'SELECT character_id, route, arrive_at FROM travel_trips',
    );
    for (const r of rows)
      this.trips.set(r.character_id, { route: r.route, arriveAt: new Date(r.arrive_at).getTime() });
  }

  tripOf(characterId: number): Trip | undefined {
    return this.trips.get(characterId);
  }

  /**
   * Boards a route: checks the level and the fee, takes the fee, and puts the player on the
   * deck (or straight at the destination when the route has no deck).
   */
  async board(characterId: number, routeId: number): Promise<{ arriveAt: number | null }> {
    const route = this.route(routeId);
    if (!route) throw new TravelFailure('travel.no_route');
    if (this.trips.has(characterId)) throw new TravelFailure('travel.busy');
    const chars = this.chars();
    const level = (await chars.progress.progress(characterId)).level;
    if (level < route.min_level)
      throw new TravelFailure('travel.level', { level: route.min_level });
    if (route.fee > 0) {
      try {
        await chars.gold.change(characterId, -route.fee, `travel:${route.id}`);
      } catch (err) {
        if ((err as { code?: string }).code === 'not_enough_gold')
          throw new TravelFailure('travel.gold', { fee: route.fee });
        throw err;
      }
    }
    if (route.deck_map === null || route.seconds === 0) {
      this.place(characterId, route.to_map, route.to_x, route.to_y);
      return { arriveAt: null };
    }
    const arriveAt = this.clock() + route.seconds * 1000;
    this.trips.set(characterId, { route: route.id, arriveAt });
    await this.ctx.db.query(
      `INSERT INTO travel_trips (character_id, route, arrive_at) VALUES ($1, $2, $3)
       ON CONFLICT (character_id) DO UPDATE SET route = $2, arrive_at = $3`,
      [characterId, route.id, new Date(arriveAt)],
    );
    const deck = this.world().field(route.deck_map);
    const inst = this.world().instance(deck.id)!;
    this.place(characterId, route.deck_map, inst.map.spawn_x, inst.map.spawn_y);
    return { arriveAt };
  }

  /** Arrives every player online whose trip is due. */
  async purged(characterId: number): Promise<void> {
    this.trips.delete(characterId);
    await this.ctx.db.query('DELETE FROM travel_trips WHERE character_id = $1', [characterId]);
  }

  async tick(): Promise<void> {
    const now = this.clock();
    for (const [characterId, trip] of [...this.trips]) {
      if (trip.arriveAt > now) continue;
      if (this.combat().entityOf(characterId) === undefined) continue;
      const route = this.route(trip.route);
      this.trips.delete(characterId);
      await this.ctx.db.query('DELETE FROM travel_trips WHERE character_id = $1', [characterId]);
      if (route) this.place(characterId, route.to_map, route.to_x, route.to_y);
    }
  }

  private place(characterId: number, map: number, x: number, y: number): void {
    const entity = this.combat().entityOf(characterId);
    if (entity === undefined) return;
    const space = this.world().field(map);
    this.world().moveTo(entity, space.id, { x, y });
  }
}
