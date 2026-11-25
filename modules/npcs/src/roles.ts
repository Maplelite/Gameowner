import type { EntityId, z } from '@mmorpg/sdk';
import { MARKERS, type Marker, type NpcDef, type PlacementRow } from './content.js';

/**
 * A service a module offers through NPCs (Review D7): `storage` (inventory), `shop`
 * (shops, B6.7), `quests` (quests, B7.1). npcs shows it as a button under the greeting and
 * emits `npc.interacted` with it when chosen; the module that registered it listens and
 * opens its window. npcs depends on none of them: they register here (an optional
 * dependency on npcs), so a role whose module is off is not registered and is skipped.
 */
export interface RoleDef {
  /** The role's name in NPC content. */
  role: string;
  /** The module that offers it. */
  module: string;
  /** The string key of its button. */
  label: string;
  /** Checks the role's parameters at publish (`{ shop: '12' }`); any by default. */
  params?: z.ZodType<Record<string, string>>;
  /**
   * False for a role that is no service to choose but a tag other modules read (town
   * guards, B7.1b: `withRole`): it has no button. True by default.
   */
  button?: boolean;
  /**
   * The window the role opened (storage, a shop) must close: the player walked away from the
   * NPC (past its talk range and `leaveSlack`), changed maps, died, left, or the NPC went.
   */
  closed?: (characterId: number) => void;
}

/** Removes what was registered; call it from the registering module's stop(). */
export type Unregister = () => void;

/** The roles modules offer, by name (design 2.9.5: a module-registered registry). */
export class Roles {
  private readonly entries = new Map<string, RoleDef>();

  register(def: RoleDef): Unregister {
    if (this.entries.has(def.role)) throw new Error(`role ${def.role} is already registered`);
    this.entries.set(def.role, def);
    return () => {
      if (this.entries.get(def.role) === def) this.entries.delete(def.role);
    };
  }

  get(role: string): RoleDef | undefined {
    return this.entries.get(role);
  }

  has(role: string): boolean {
    return this.entries.has(role);
  }

  list(): RoleDef[] {
    return [...this.entries.values()];
  }
}

/** Who looks at an NPC, for a marker or a condition: a player in the world. */
export interface Viewer {
  characterId: number;
  entity: EntityId;
}

/** A live NPC as other modules see it. */
export interface NpcRef {
  entity: EntityId;
  spaceId: string;
  def: NpcDef;
  placement: PlacementRow;
}

/**
 * Says the marker one player sees over an NPC (quests, B7.1: `available` where the player
 * can take a quest, `ready` where one can be handed in), or undefined to say nothing.
 */
export type MarkerProvider = (viewer: Viewer, npc: NpcRef) => Marker | undefined;

/**
 * Marker providers by name. The marker a player sees is the highest of the NPC's own and
 * what every provider says, in `MARKERS` order (a quest ready to hand in over a speech
 * marker). A provider whose answer changed calls `changed` so players see it at once.
 */
export class Markers {
  private readonly entries = new Map<string, MarkerProvider>();
  /** Told when a provider says markers changed (npcs sends them again). */
  onChanged: (characterId: number | undefined) => void = () => {};

  register(name: string, provider: MarkerProvider): Unregister {
    if (this.entries.has(name)) throw new Error(`marker provider ${name} is already registered`);
    this.entries.set(name, provider);
    this.onChanged(undefined);
    return () => {
      if (this.entries.get(name) !== provider) return;
      this.entries.delete(name);
      this.onChanged(undefined);
    };
  }

  /** What a player sees over an NPC: the highest of its own marker and the providers'. */
  markerFor(viewer: Viewer, npc: NpcRef): Marker {
    let best = MARKERS.indexOf(npc.def.marker);
    for (const provider of this.entries.values()) {
      const said = provider(viewer, npc);
      const i = said === undefined ? -1 : MARKERS.indexOf(said);
      if (i > best) best = i;
    }
    return MARKERS[Math.max(0, best)]!;
  }

  /** A provider's answers changed for one player, or for everyone (undefined). */
  changed(characterId?: number): void {
    this.onChanged(characterId);
  }

  names(): string[] {
    return [...this.entries.keys()];
  }
}
