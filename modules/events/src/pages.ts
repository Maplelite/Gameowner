import type { ContentSnapshot, EntityId, ModuleContext } from '@mmorpg/sdk';
import { switchDefs, variableDefs, type MapEventRow, type PageRow } from './content.js';
import {
  selfKey,
  switchKey,
  variableKey,
  type EventState,
  type Owner,
  type Realm,
} from './state.js';

/** An event as a map space runs it: its row and pages from the space's content version. */
export interface LiveEvent {
  row: MapEventRow;
  /** Highest page number first: the first whose conditions hold is active. */
  pages: PageRow[];
  snapshot: ContentSnapshot;
}

/** Whom pages are worked out for: a player in the world, or the map (no player). */
export interface Viewer {
  characterId: number | null;
  entity: EntityId | null;
  spaceId: string;
  realm: Realm;
}

/** inventory's condition for an item carried (B6.2); without inventory nothing is carried. */
const HAS_ITEM = 'inventory.has';

/**
 * Page selection (design 2.11.1): the active page is the highest-numbered one whose
 * conditions hold for the viewer. A player's switches, variables and self switches are
 * theirs; the map sees everyone's only, so a page that needs a player's own value, an item
 * or a registered condition about a player is never active for the map.
 */
export class Pages {
  constructor(
    private readonly ctx: ModuleContext,
    private readonly state: EventState,
  ) {}

  /** The value of a switch, variable or self switch for a viewer, in its scope. */
  private value(key: string, scope: 'player' | 'global', viewer: Viewer): number | undefined {
    if (scope === 'player') {
      if (viewer.characterId === null) return undefined;
      return this.state.read(key, { characterId: viewer.characterId, realm: viewer.realm });
    }
    return this.state.read(key, { characterId: null, realm: viewer.realm });
  }

  /** Whether a switch is on for a viewer (an unknown switch is off). */
  switchOn(snapshot: ContentSnapshot, id: number, viewer: Viewer): boolean {
    const def = snapshot.get(switchDefs, id);
    return def !== undefined && (this.value(switchKey(id), def.scope, viewer) ?? 0) !== 0;
  }

  /** A variable's value for a viewer (its `initial` until set; 0 when unknown). */
  variable(snapshot: ContentSnapshot, id: number, viewer: Viewer): number {
    const def = snapshot.get(variableDefs, id);
    if (!def) return 0;
    return this.value(variableKey(id), def.scope, viewer) ?? def.initial;
  }

  /** Who an event's self switch belongs to for a viewer; null when the viewer has none. */
  selfOwner(row: MapEventRow, viewer: Viewer): Owner | null {
    if (row.self_scope === 'global') return { characterId: null, realm: viewer.realm };
    return viewer.characterId === null
      ? null
      : { characterId: viewer.characterId, realm: viewer.realm };
  }

  selfOn(row: MapEventRow, letter: string, viewer: Viewer): boolean {
    const owner = this.selfOwner(row, viewer);
    return owner !== null && (this.state.read(selfKey(row.id, letter), owner) ?? 0) !== 0;
  }

  /** Whether a page's conditions hold for a viewer. */
  holds(event: LiveEvent, page: PageRow, viewer: Viewer): boolean {
    const c = page.conditions;
    const { snapshot } = event;
    if (c.switch !== null && !this.switchOn(snapshot, c.switch, viewer)) return false;
    if (c.switch2 !== null && !this.switchOn(snapshot, c.switch2, viewer)) return false;
    if (c.variable !== null && this.variable(snapshot, c.variable, viewer) < c.variable_min) {
      return false;
    }
    if (c.self_switch !== null && !this.selfOn(event.row, c.self_switch, viewer)) return false;
    const data = { characterId: viewer.characterId, event: event.row.id };
    if (c.item !== null) {
      if (viewer.entity === null || !this.ctx.conditions.has(HAS_ITEM)) return false;
      const node = { condition: HAS_ITEM, params: { item: c.item, quantity: 1 } };
      if (!this.evaluate(node, viewer, data)) return false;
    }
    if (c.when !== null && !this.evaluate(c.when, viewer, data)) return false;
    return true;
  }

  private evaluate(
    node: NonNullable<PageRow['conditions']['when']>,
    viewer: Viewer,
    data: Record<string, unknown>,
  ): boolean {
    try {
      return this.ctx.conditions.evaluate(node, viewer.entity, { spaceId: viewer.spaceId, data });
    } catch (err) {
      this.ctx.log.warn('an event page condition failed: the page is not active', {
        err: String(err),
      });
      return false;
    }
  }

  /** The active page of an event for a viewer: the highest-numbered whose conditions hold. */
  active(event: LiveEvent, viewer: Viewer): PageRow | undefined {
    for (const page of event.pages) if (this.holds(event, page, viewer)) return page;
    return undefined;
  }
}
