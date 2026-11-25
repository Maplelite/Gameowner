import { commonEvents } from '@mmorpg/module-events';
import { npcDefs, placements } from '@mmorpg/module-npcs';
import { travelRoutes } from '@mmorpg/module-travel';
import { CAPITAL_SPOTS } from '../capitals/layout.js';
import { deckMap } from '../capitals/world.js';
import { writeMaps } from '../capitals/write.js';
import { CAPITAL_NPC_BASE, MAPS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { readAtlas } from '../tidewick/world.js';
import { lookOf, readWorld, TOWN_SIZE } from '../world/build.js';
import { rows, type Part, type Writer } from '../write.js';

/**
 * Ferries and airships between the landmasses (the Project's travel-network.md, 18 November),
 * as rows of the travel module (owner, 19 November: "Make the ferries take X time- make them
 * generic ill design the boats"). Each route has a fee, a level, a deck map and a trip of 60
 * seconds to start with; every number is the owner's to change in the Database. The decks are
 * one placeholder boat each, for the owner to redesign. Each dock town's travel person boards
 * its routes; each kingdom city also has a home ship to its capital, instant and dearer.
 * Never toward Firstlight Isle (owner, 18 November).
 *
 * Quick travel by cart (owner, 20 November: "can go to any if you have the gold"): a cart driver
 * in every town and capital takes the player to any town, instantly, for a fee; no list of
 * visited towns. The towns are grouped by land, five to a page with "More".
 */

/** The deck maps, 1500 on: placeholders on open water. */
export const DECKS = {
  north: { id: 1500, name: 'Northern Sea Deck', fog: '#d4e4ea' },
  south: { id: 1501, name: 'Southern Sea Deck', fog: '#f6e6c8' },
  cape: { id: 1502, name: 'Cape Deck', fog: '#e8dcc0' },
  barge: { id: 1503, name: 'Barge Deck', fog: '#c8ccd0' },
  airship: { id: 1504, name: 'Airship Deck', fog: '#e6eef6' },
  narrow: { id: 1505, name: 'Narrow Sea Deck', fog: '#c4d4e0' },
  high: { id: 1506, name: 'High Deck', fog: '#f0f0f6' },
} as const;
type Deck = keyof typeof DECKS;

/** One route: from a dock to a place, its kind, level and deck (none: instant). */
interface RouteSpec {
  from: string;
  to: string;
  kind: 'ship' | 'airship';
  level: number;
  deck: Deck | null;
  label: string;
}

const both = (
  a: string,
  b: string,
  kind: RouteSpec['kind'],
  level: number,
  deck: Deck,
  label: string,
) => [
  { from: a, to: b, kind, level, deck, label },
  { from: b, to: a, kind, level, deck, label },
];

/** The doc's ferries and airships. Town codes are world/lines.ts's; the capitals are named. */
export const ROUTE_SPECS: RouteSpec[] = [
  // Coast ferry (40): each capital to its side's cities in Frostreach and the Embersands.
  ...both('candlemere', 'frostgate', 'ship', 40, 'north', 'Coast ferry'),
  ...both('candlemere', 'sandhaven', 'ship', 40, 'south', 'Coast ferry'),
  ...both('saffron', 'icewharf', 'ship', 40, 'north', 'Coast ferry'),
  ...both('saffron', 'duneharbor', 'ship', 40, 'south', 'Coast ferry'),
  // Bazaar run (45) and the Deepmine barge (55): neutral.
  ...both('bazaar', 'coldwell', 'ship', 45, 'cape', 'Bazaar run'),
  ...both('coldwell', 'deepmine', 'ship', 55, 'barge', 'Deepmine barge'),
  // The first airship (60): one way, to Westshard.
  {
    from: 'frostgate',
    to: 'stormlanding',
    kind: 'airship',
    level: 60,
    deck: 'airship',
    label: 'First airship',
  },
  {
    from: 'sandhaven',
    to: 'stormlanding',
    kind: 'airship',
    level: 60,
    deck: 'airship',
    label: 'First airship',
  },
  {
    from: 'icewharf',
    to: 'tidefort',
    kind: 'airship',
    level: 60,
    deck: 'airship',
    label: 'First airship',
  },
  {
    from: 'duneharbor',
    to: 'tidefort',
    kind: 'airship',
    level: 60,
    deck: 'airship',
    label: 'First airship',
  },
  // Driftport ferry (70) and the Exchange ferry (82): neutral.
  ...both('driftport', 'marblecross', 'ship', 70, 'narrow', 'Driftport ferry'),
  ...both('marblecross', 'exchange', 'airship', 82, 'high', 'Exchange ferry'),
  // The kingdom airships (70, 82).
  ...both('stormlanding', 'silverhelm', 'airship', 70, 'airship', 'Kingdom airship'),
  ...both('silverhelm', 'brassward', 'airship', 82, 'airship', 'Kingdom airship'),
  ...both('tidefort', 'goldcolumn', 'airship', 70, 'airship', 'Kingdom airship'),
  ...both('goldcolumn', 'copperward', 'airship', 82, 'airship', 'Kingdom airship'),
  // Home ships: every kingdom city to its capital, instant.
  ...['frostgate', 'sandhaven', 'stormlanding', 'silverhelm', 'brassward', 'wingrest'].map(
    (from): RouteSpec => ({
      from,
      to: 'candlemere',
      kind: 'ship',
      level: 0,
      deck: null,
      label: 'Home ship',
    }),
  ),
  ...['icewharf', 'duneharbor', 'tidefort', 'goldcolumn', 'copperward', 'talonhold'].map(
    (from): RouteSpec => ({
      from,
      to: 'saffron',
      kind: 'ship',
      level: 0,
      deck: null,
      label: 'Home ship',
    }),
  ),
];

/** A route's fee: 50 gold a level of the route, and 5,000 for an instant home ship. */
export const feeOf = (r: RouteSpec) => (r.deck === null ? 5000 : r.level * 50);

/** The capitals' dockmasters: their people 70. */
const DOCKMASTER = 70;

/** The first dock event id; one common event for each dock, in the order of `docks()`. */
const DOCK_EVENT = 8501;

interface Place {
  map: number;
  name: string;
  x: number;
  y: number;
}

/** Each town code's map, name and arrival point (the middle; the capitals' docks). */
function places(): Map<string, Place> {
  const w = readWorld();
  const out = new Map<string, Place>();
  for (const t of w.towns)
    out.set(t.code, {
      map: t.id,
      name: t.name,
      x: px(TOWN_SIZE.width / 2),
      y: px(TOWN_SIZE.height / 2),
    });
  const docks = { x: px(CAPITAL_SPOTS.docks.x), y: px(CAPITAL_SPOTS.docks.y) };
  out.set('candlemere', { map: MAPS.candlemere, name: 'Candlemere', ...docks });
  out.set('saffron', { map: MAPS.portSaffron, name: 'Port Saffron', ...docks });
  return out;
}

/** The routes with their row ids (1 on, in the order of `ROUTE_SPECS`). */
export function routes() {
  return ROUTE_SPECS.map((r, i) => ({ ...r, id: i + 1 }));
}

/** The docks: each town with a route from it, and its common event. */
export function docks(): { code: string; event: number; routes: ReturnType<typeof routes> }[] {
  const codes = [...new Set(ROUTE_SPECS.map((r) => r.from))];
  return codes.map((code, i) => ({
    code,
    event: DOCK_EVENT + i,
    routes: routes().filter((r) => r.from === code),
  }));
}

export const routeKey = (id: number) => `opening.route.${id}`;
const dockKey = (code: string) => `opening.dock.${code}`;

export function travelStrings(): Record<string, string> {
  const at = places();
  const out: Record<string, string> = {
    'opening.dock.not_now': 'Not now',
    'opening.npc.dockmaster': 'Dockmaster',
  };
  for (const r of routes()) {
    const to = at.get(r.to)!.name;
    out[routeKey(r.id)] =
      r.deck === null
        ? `${r.label} to ${to} (${feeOf(r)} gold)`
        : `${r.label} to ${to} (${feeOf(r)} gold, level ${r.level})`;
  }
  for (const d of docks()) {
    out[dockKey(d.code)] =
      'Where to? The trip takes a little while on deck, and the fare is paid as you board.';
  }
  for (const deck of Object.values(DECKS)) out[`opening.map.deck.${deck.id}`] = deck.name;
  return { ...out, ...cartStrings() };
}

type Cmd = { command: string; params: Record<string, unknown>; indent: number };
const cmd = (command: string, params: Record<string, unknown> = {}, indent = 0): Cmd => ({
  command,
  params,
  indent,
});

/** A dock's event: its words, the list of its routes and "Not now", and the boarding. */
function dockCommands(d: ReturnType<typeof docks>[number]): Cmd[] {
  const list: Cmd[] = [
    cmd('events.show-text', { pages: [dockKey(d.code)], speaker: 'self', name: '' }),
    cmd('events.choices', {
      choices: [...d.routes.map((r) => routeKey(r.id)), 'opening.dock.not_now'],
      cancel: d.routes.length,
      text: '',
      speaker: 'self',
      name: '',
    }),
  ];
  d.routes.forEach((r, i) => {
    list.push(cmd('events.when', { index: i }), cmd('travel.board', { route: r.id }, 1));
  });
  list.push(cmd('events.when', { index: d.routes.length }), cmd('events.end'));
  return list;
}

/** The common event of a dock town (by town code), for its travel person. */
export const dockEventOf = (code: string): number | undefined =>
  docks().find((d) => d.code === code)?.event;

/** The cart routes' row ids, 500 on; the cart's common event; its drivers' ids. */
const CART_ROUTE = 500;
export const CART_EVENT = 8600;
const CART_DRIVER = 2900;
const CAPITAL_CART = 71;
/** The cart fare, the same to every town (the owner's to change in the Database). */
export const CART_FEE = 500;

/** The lands the cart lists the towns under, in order; the capitals first. */
const LANDS: readonly [string, string][] = [
  ['capital', 'The capitals'],
  ['grass', 'The green kingdoms'],
  ['coast', 'The coast'],
  ['snow', 'The snow'],
  ['sand', 'The sands'],
  ['stone', 'The stone lands'],
  ['dark', 'The dark woods'],
  ['ash', 'The ash fields'],
];

/** Every town the cart goes to, with its route id and land. */
export function cartRoutes(): { id: number; code: string; land: string }[] {
  const w = readWorld();
  const list = [
    { code: 'candlemere', land: 'capital' },
    { code: 'saffron', land: 'capital' },
    ...w.towns.map((t) => ({ code: t.code, land: t.biome as string })),
  ];
  return list.map((t, i) => ({ ...t, id: CART_ROUTE + i }));
}

const cartKey = (code: string) => `opening.cart.${code}`;
const landKey = (land: string) => `opening.cart.land.${land}`;

/** A list of up to any number of picks: five a page, then "More" to the next page. */
function menu(items: { label: string; then: Cmd[] }[], indent: number): Cmd[] {
  const page = items.length <= 5 ? items : items.slice(0, 4);
  const more = items.length <= 5 ? [] : items.slice(4);
  const labels = [...page.map((i) => i.label), ...(more.length ? ['opening.cart.more'] : [])];
  const out: Cmd[] = [
    cmd(
      'events.choices',
      {
        choices: [...labels, 'opening.dock.not_now'],
        cancel: labels.length,
        text: '',
        speaker: 'self',
        name: '',
      },
      indent,
    ),
  ];
  page.forEach((item, i) => {
    out.push(cmd('events.when', { index: i }, indent));
    for (const c of item.then) out.push({ ...c, indent: c.indent + indent + 1 });
  });
  if (more.length) {
    out.push(cmd('events.when', { index: page.length }, indent));
    out.push(...menu(more, indent + 1));
  }
  out.push(cmd('events.when', { index: labels.length }, indent), cmd('events.end', {}, indent));
  return out;
}

/** The cart's event: pick a land, then a town, and ride there. */
export function cartCommands(): Cmd[] {
  const all = cartRoutes();
  return [
    cmd('events.show-text', { pages: ['opening.cart.hi'], speaker: 'self', name: '' }),
    ...menu(
      LANDS.filter(([land]) => all.some((r) => r.land === land)).map(([land]) => ({
        label: landKey(land),
        then: menu(
          all
            .filter((r) => r.land === land)
            .map((r) => ({ label: cartKey(r.code), then: [cmd('travel.board', { route: r.id })] })),
          0,
        ),
      })),
      0,
    ),
  ];
}

function cartStrings(): Record<string, string> {
  const at = places();
  const out: Record<string, string> = {
    'opening.cart.hi': `Hop on. Any town you like, ${CART_FEE} gold, and we're there before you know it.`,
    'opening.cart.more': 'More…',
    'opening.npc.cart': 'Cart Driver',
  };
  for (const [land, name] of LANDS) out[landKey(land)] = name;
  for (const r of cartRoutes()) out[cartKey(r.code)] = at.get(r.code)!.name;
  return out;
}

export const travel: Part = {
  id: 'travel',
  async write(w: Writer) {
    if (!w.ctx.modules.has('travel')) return;
    const { atlas } = await readAtlas();
    await writeMaps(
      w,
      Object.values(DECKS).map((d) =>
        deckMap(atlas.objects, d.id, `opening.map.deck.${d.id}`, d.fog),
      ),
    );
    const at = places();
    await w.saveAll(
      rows(
        travelRoutes,
        routes().map((r) => {
          const to = at.get(r.to)!;
          return {
            id: r.id,
            name: routeKey(r.id),
            kind: r.kind,
            fee: feeOf(r),
            min_level: r.level,
            deck_map: r.deck === null ? null : DECKS[r.deck].id,
            seconds: r.deck === null ? 0 : 60,
            to_map: to.map,
            to_x: to.x,
            to_y: to.y,
          };
        }),
      ),
    );
    await w.saveAll(
      rows(
        travelRoutes,
        cartRoutes().map((r) => {
          const to = at.get(r.code)!;
          return {
            id: r.id,
            name: cartKey(r.code),
            kind: 'cart' as const,
            fee: CART_FEE,
            min_level: 0,
            deck_map: null,
            seconds: 0,
            to_map: to.map,
            to_x: to.x,
            to_y: to.y,
          };
        }),
      ),
    );
    if (w.ctx.modules.has('events'))
      await w.saveAll(
        rows(commonEvents, [
          ...docks().map((d) => ({
            id: d.event,
            name: `Dock: ${d.code}`,
            commands: dockCommands(d),
          })),
          { id: CART_EVENT, name: 'Cart', commands: cartCommands() },
        ]),
      );
    // A cart driver in every town, beside its middle.
    if (w.ctx.modules.has('events') && w.ctx.modules.has('npcs')) {
      const towns = readWorld().towns;
      for (const [i, t] of towns.entries()) {
        const id = CART_DRIVER + i;
        await w.save(npcDefs, {
          id,
          name: 'opening.npc.cart',
          sprite: lookOf(id),
          greeting: 'opening.cart.hi',
        });
        await w.save(placements, {
          id,
          npc: id,
          map: t.id,
          x: px(TOWN_SIZE.width / 2 + 4),
          y: px(TOWN_SIZE.height / 2 + 10),
          facing: 'down',
          common_event: CART_EVENT,
        });
      }
    }
    // The capitals' dockmasters, by the docks where the island ship lands.
    if (w.ctx.modules.has('events') && w.ctx.modules.has('npcs')) {
      for (const [code, map, base] of [
        ['candlemere', MAPS.candlemere, CAPITAL_NPC_BASE.aurenhold],
        ['saffron', MAPS.portSaffron, CAPITAL_NPC_BASE.solmara],
      ] as const) {
        const id = base + DOCKMASTER;
        await w.save(npcDefs, {
          id,
          name: 'opening.npc.dockmaster',
          sprite: lookOf(id),
          greeting: dockKey(code),
        });
        await w.save(placements, {
          id,
          npc: id,
          map,
          x: px(CAPITAL_SPOTS.docks.x + 2),
          y: px(CAPITAL_SPOTS.docks.y - 1),
          facing: 'down',
          common_event: dockEventOf(code) ?? null,
        });
        const cart = base + CAPITAL_CART;
        await w.save(npcDefs, {
          id: cart,
          name: 'opening.npc.cart',
          sprite: lookOf(cart),
          greeting: 'opening.cart.hi',
        });
        await w.save(placements, {
          id: cart,
          npc: cart,
          map,
          x: px(CAPITAL_SPOTS.docks.x + 4),
          y: px(CAPITAL_SPOTS.docks.y - 1),
          facing: 'down',
          common_event: CART_EVENT,
        });
      }
    }
  },
};
