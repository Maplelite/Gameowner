import type { MessageDef } from '@mmorpg/sdk';
import {
  BLOCKS,
  cancelMessage,
  closeMessage,
  craftMessage,
  disassembleMessage,
  doneMessage,
  DONE_KINDS,
  gatherMessage,
  levelsMessage,
  nodesMessage,
  progressMessage,
  refreshMessage,
  refusedMessage,
  windowMessage,
  type CraftGearView,
  type CraftItemView,
  type CraftProfessionView,
  type CraftRecipeView,
} from './messages.js';

/**
 * The browser half of crafting: its messages, its strings and a small client that keeps the
 * window the server last sent (professions with levels, recipes with what the player holds,
 * gold), the nodes on the map, the work in progress and the answer to the latest request. It
 * only asks: every chance, cost and refusal is the server's. No server code, so client-web
 * can bundle it.
 */
export * from './messages.js';
export { CRAFTING_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface CraftNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

export interface CraftRecipe extends Omit<CraftRecipeView, 'block'> {
  block: (typeof BLOCKS)[number];
  /** True when the player holds every ingredient and the gold. */
  affordable: boolean;
}

export interface CraftProfession extends Omit<CraftProfessionView, 'kind'> {
  kind: 'crafting' | 'gathering';
}

export interface MapNode {
  id: number;
  node: number;
  name: string;
  x: number;
  y: number;
  radius: number;
  item: number;
  icon: string;
  profession: number;
  level: number;
  ready: boolean;
}

export interface CraftState {
  open: boolean;
  profession: number;
  gold: number;
  disassemble: boolean;
  professions: CraftProfession[];
  recipes: CraftRecipe[];
  /** The gear in the bag with its take-apart fee and results. */
  gear: CraftGearView[];
  /** Every profession with this player's level and points, window open or not. */
  levels: CraftProfession[];
  defs: Map<number, CraftItemView>;
  /** The nodes on the player's map. */
  nodes: MapNode[];
  /** Work in progress: a craft or a gather, with when it started on this client's clock. */
  work: { kind: 'craft' | 'gather'; subject: number; durationMs: number; startedAt: number } | null;
  refused: { messageKey: string; params: Record<string, string>; at: number } | null;
  done: {
    kind: (typeof DONE_KINDS)[number];
    subject: number;
    results: { item: number; quantity: number }[];
    gold: number;
    profession: number;
    levelUp: number;
    at: number;
  } | null;
  /** A request is on its way: another is not sent until it is answered. */
  busy: boolean;
}

/** How long a sent request holds back the next without an answer (its answer may be lost). */
const ANSWER_MS = 3000;

/**
 * The player's crafting on this client. One request goes out at a time; a craft or gather
 * that takes time keeps the next held back until the server says it ended.
 */
export class CraftClient {
  private state: CraftState = {
    open: false,
    profession: 0,
    gold: 0,
    disassemble: false,
    professions: [],
    recipes: [],
    gear: [],
    levels: [],
    defs: new Map(),
    nodes: [],
    work: null,
    refused: null,
    done: null,
    busy: false,
  };
  private readonly listeners = new Set<(state: CraftState) => void>();
  private requests = 0;
  private readonly session = Math.random().toString(36).slice(2, 10);
  private waiting: { request: string; at: number } | null = null;

  constructor(private readonly net: CraftNet) {
    net.on(windowMessage, (m) => {
      this.state = {
        ...this.state,
        open: m.open,
        profession: m.profession,
        gold: m.gold,
        disassemble: m.disassemble,
        professions: m.professions.map((p) => ({
          ...p,
          kind: p.kind === 1 ? ('gathering' as const) : ('crafting' as const),
        })),
        recipes: m.recipes.map((r) => ({
          ...r,
          block: BLOCKS[r.block] ?? 'none',
          affordable: m.gold >= r.gold && r.ingredients.every((i) => i.have >= i.need),
        })),
        defs: new Map(m.defs.map((d) => [d.id, d])),
        gear: m.gear,
      };
      this.changed();
    });
    net.on(levelsMessage, (m) => {
      this.state = {
        ...this.state,
        levels: m.professions.map((p) => ({
          ...p,
          kind: p.kind === 1 ? ('gathering' as const) : ('crafting' as const),
        })),
      };
      this.changed();
    });
    net.on(nodesMessage, (m) => {
      this.state = { ...this.state, nodes: m.nodes };
      this.changed();
    });
    net.on(progressMessage, (m) => {
      this.state = {
        ...this.state,
        work: m.active
          ? {
              kind: m.kind === 1 ? 'gather' : 'craft',
              subject: m.subject,
              durationMs: m.durationMs,
              startedAt: Date.now(),
            }
          : null,
      };
      this.changed();
    });
    net.on(doneMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        refused: null,
        done: {
          kind: DONE_KINDS[m.kind] ?? 'crafted',
          subject: m.subject,
          results: m.results,
          gold: m.gold,
          profession: m.profession,
          levelUp: m.levelUp,
          at: Date.now(),
        },
      };
      this.changed();
    });
    net.on(refusedMessage, (m) => {
      this.answered(m.request);
      this.state = {
        ...this.state,
        done: null,
        refused: {
          messageKey: m.messageKey,
          params: Object.fromEntries(m.params.map((p) => [p.key, p.value])),
          at: Date.now(),
        },
      };
      this.changed();
    });
  }

  private changed(): void {
    this.state = { ...this.state, busy: this.isBusy() };
    for (const fn of [...this.listeners]) fn(this.state);
  }

  private isBusy(now = Date.now()): boolean {
    return this.waiting !== null && now - this.waiting.at < ANSWER_MS;
  }

  private answered(request: string): void {
    if (this.waiting?.request === request) this.waiting = null;
  }

  get current(): Readonly<CraftState> {
    return this.state;
  }

  onChange(fn: (state: CraftState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The node placement the player stands within the radius of, nearest first. */
  nodeNear(x: number, y: number): MapNode | undefined {
    let best: MapNode | undefined;
    let bestDistance = Infinity;
    for (const n of this.state.nodes) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d <= n.radius && d < bestDistance) {
        best = n;
        bestDistance = d;
      }
    }
    return best;
  }

  /** Sends a request unless one is still waiting for its answer; false when held back. */
  private ask<T extends { request: string }>(
    def: MessageDef<T>,
    payload: Omit<T, 'request'>,
    needsWindow = true,
  ): boolean {
    if ((needsWindow && !this.state.open) || this.isBusy() || this.state.work) return false;
    const request = `${this.session}-${++this.requests}`;
    this.waiting = { request, at: Date.now() };
    this.net.send(def, { ...payload, request } as T);
    this.net.flush();
    this.changed();
    return true;
  }

  /** Crafts a recipe of the open window. */
  craft(recipe: number): boolean {
    return this.ask(craftMessage, { recipe });
  }

  /** Gathers a node placement the player stands by. */
  gather(placement: number): boolean {
    return this.ask(gatherMessage, { placement }, false);
  }

  /** Takes apart the gear at (tab, slot). */
  disassemble(tab: string, slot: number): boolean {
    return this.ask(disassembleMessage, { tab, slot });
  }

  /** Stops the craft or gather in progress. */
  cancel(): void {
    this.net.send(cancelMessage, undefined);
    this.net.flush();
  }

  /** Asks for the window again (the bag changed, so the counts have). */
  refresh(): void {
    if (!this.state.open) return;
    this.net.send(refreshMessage, undefined);
    this.net.flush();
  }

  close(): void {
    if (!this.state.open) return;
    this.net.send(closeMessage, undefined);
    this.net.flush();
    this.state = { ...this.state, open: false, recipes: [], gear: [] };
    this.waiting = null;
    this.changed();
  }
}
