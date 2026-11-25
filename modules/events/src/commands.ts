import { z } from '@mmorpg/sdk';
import { maps, type WorldApi } from '@mmorpg/module-core-world';
import type { MovementApi } from '@mmorpg/module-movement';
import { mapEvents, parseLook, SELF_SWITCHES } from './content.js';
import { CommandFailure, type EventCommandDef, type EventCommands } from './interpreter.js';
import type { EventsService } from './service.js';

type BuiltIn<P> = EventCommandDef<P>;

/**
 * The commands events ships in B6.8 (design 2.11.4): waiting, the event's self switches, its
 * look, and taking the player to a map. B6.9 adds messages, flow control, the state commands
 * and the script command; items are inventory's kernel commands (`inventory.give`,
 * `inventory.take`), run as the event's script caller.
 */
export function builtIns(
  service: EventsService,
  world: () => WorldApi,
  movement: () => MovementApi,
) {
  const wait: BuiltIn<{ ms: number }> = {
    name: 'events.wait',
    module: 'events',
    description: 'Wait this many milliseconds before the next command',
    params: z.object({ ms: z.number().int().min(0).max(600_000) }),
    run: (_ctx, p) => ({ wait: p.ms }),
  };

  const selfSwitch: BuiltIn<{
    letter: (typeof SELF_SWITCHES)[number];
    on: boolean;
    event: number | null;
  }> = {
    name: 'events.self-switch',
    module: 'events',
    description:
      "Turn one of this event's self switches (A to D), or another event's (name it), on or off, for the player or everyone as the event says",
    params: z.object({
      letter: z.enum(SELF_SWITCHES),
      on: z.boolean().default(true),
      event: z.number().int().positive().nullable().default(null),
    }),
    run: async (ctx, p) => {
      await service.values.setSelf(ctx.run, p.letter, p.on, p.event);
    },
    check: (p, v, where) => {
      if (p.event !== null && !v.rows(mapEvents).some((e) => e.id === p.event)) {
        v.error(`${where}: events.self-switch: event ${p.event} does not exist`);
      }
    },
  };

  const look: BuiltIn<{ look: string; solid: boolean | null; for: 'player' | 'map' }> = {
    name: 'events.look',
    module: 'events',
    description:
      "Change this event's look (and whether it blocks) while its page lasts, for the player or everyone on the map",
    params: z.object({
      look: z.string().max(512).default(''),
      solid: z.boolean().nullable().default(null),
      for: z.enum(['player', 'map']).default('player'),
    }),
    run: (ctx, p) => {
      const parsed = parseLook(p.look);
      if ('error' in parsed) throw new CommandFailure(`events.look: ${parsed.error}`);
      if (ctx.run.eventId === null) throw new CommandFailure('a common event has no look');
      service.setLook(ctx.run, p.look, p.solid, p.for === 'map' || ctx.characterId === null);
    },
    check: (p, v, where) => {
      const parsed = parseLook(p.look);
      if ('error' in parsed) v.error(`${where}: events.look: ${parsed.error}`);
    },
  };

  const transfer: BuiltIn<{ map: number; x: number; y: number }> = {
    name: 'events.transfer',
    module: 'events',
    description: 'Take the player to a point of a map (the same map: a step there at once)',
    params: z.object({
      map: z.number().int().positive(),
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
    }),
    run: (ctx, p) => {
      if (ctx.entity === null) throw new CommandFailure('only a player can be taken to a map');
      const w = world();
      const inst = w.instance(ctx.spaceId);
      if (!inst) throw new CommandFailure('the player is not on a map');
      if (p.map === inst.mapId) {
        if (p.x >= inst.grid.pixelWidth || p.y >= inst.grid.pixelHeight) {
          throw new CommandFailure('that point is outside the map');
        }
        movement().teleport(ctx.entity, p.x, p.y);
        return;
      }
      let target;
      try {
        // A test play's copy goes to its own space of the map (B4.8b), never a live one.
        target = inst.copy === null ? w.field(p.map) : w.copyField(inst.copy, p.map);
      } catch {
        throw new CommandFailure('that map cannot open');
      }
      const to = w.instance(target.id)!;
      if (p.x >= to.grid.pixelWidth || p.y >= to.grid.pixelHeight) {
        throw new CommandFailure('that point is outside the map');
      }
      w.moveTo(ctx.entity, target.id, { x: p.x, y: p.y });
      ctx.moved(target.id);
    },
    check: (p, v, where) => {
      const map = v.rows(maps).find((m) => m.id === p.map);
      if (!map) v.error(`${where}: events.transfer: map ${p.map} does not exist`);
      else if (p.x >= map.width * map.tile_size || p.y >= map.height * map.tile_size) {
        v.error(`${where}: events.transfer: the point is outside map ${p.map}`);
      }
    },
  };

  return [wait, selfSwitch, look, transfer] as BuiltIn<unknown>[];
}

/** Registers the built-in commands; gives the functions that remove them. */
export function registerBuiltIns(
  commands: EventCommands,
  list: EventCommandDef<unknown>[],
): (() => void)[] {
  return list.map((def) => commands.register(def));
}
