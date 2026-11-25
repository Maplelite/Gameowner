import type { MessageDef } from '@mmorpg/sdk';
import { MARKERS, type Marker } from './markers.js';
import {
  closedMessage,
  closeMessage,
  dialogueMessage,
  npcInfo,
  npcSay,
  refusedMessage,
  roleMessage,
  talkMessage,
  type DialogueView,
} from './messages.js';

/**
 * The browser half of npcs (B6.6): its messages, its strings and a small client that keeps
 * which entity is which NPC (as this player sees it: its marker, whether it is shown), the
 * conversation the server answered, and asks to talk and to choose a role. The server
 * decides everything. No server code, so client-web can bundle it.
 */
export * from './messages.js';
export { MARKERS, type Marker } from './markers.js';
export { NPCS_STRINGS } from './strings.js';

/** The part of client-core's GameClient this needs. */
export interface NpcNet {
  on<T>(def: MessageDef<T>, handler: (payload: T) => void): () => void;
  send<T>(def: MessageDef<T>, payload: T): void;
  flush(): void;
}

/** An NPC as this client knows it. */
export interface NpcState {
  entity: number;
  npc: number;
  /** Its name's string key. */
  name: string;
  /** Its `sprite` text: `sheet:<name>`, paper-doll layers, or empty. */
  look: string;
  radius: number;
  /** How near the player must stand to speak to it. */
  range: number;
  marker: Marker;
  /** False: this player does not see it (its placement's condition fails for them). */
  shown: boolean;
  /** The animation it plays while it stands: `stand`, `idle` or `combat_idle`. */
  idle: string;
  /** A guard's or an escort's HP and maximum as last told (hits and heals update it); 0 for any other NPC. */
  hp: number;
  maxHp: number;
  /** False for an animal: not clickable, and the context key skips it. */
  talk: boolean;
  /** Sweeps in a row it was not on screen: it is forgotten after a few. */
  missed: number;
}

/** Sweeps an NPC may miss the snapshot before it is forgotten (about three seconds). */
export const MISSED_SWEEPS = 3;

/**
 * The NPCs this player sees, and its conversation (B6.6). `talk` asks to speak to one; the
 * server answers with `npcs.dialogue` (heard with `onDialogue`), or a refusal with its
 * string key (`onRefused`). `chooseRole` asks for a role button; `close` ends the talk.
 */
export class NpcClient {
  private readonly npcs = new Map<number, NpcState>();
  private readonly changes = new Set<(entity: number, npc: NpcState) => void>();
  private readonly dialogues = new Set<(d: DialogueView) => void>();
  private readonly closings = new Set<(entity: number) => void>();
  private readonly refusals = new Set<(entity: number, messageKey: string) => void>();
  private readonly says = new Set<(entity: number, text: string, ms: number) => void>();
  private readonly stops: (() => void)[] = [];
  /** The NPC the player speaks to, as the server last said; 0 for none. */
  talking = 0;

  constructor(private readonly net: NpcNet) {
    this.stops.push(
      net.on(npcInfo, (m) => {
        const was = this.npcs.get(m.entity);
        const npc: NpcState = {
          entity: m.entity,
          npc: m.npc,
          name: m.name,
          look: m.look,
          radius: m.radius,
          range: m.range,
          marker: MARKERS[m.marker] ?? 'none',
          shown: m.shown,
          idle: m.idle,
          hp: m.hp,
          maxHp: m.maxHp,
          talk: m.talk,
          missed: 0,
        };
        this.npcs.set(m.entity, npc);
        if (!was || was.look !== npc.look || was.shown !== npc.shown || was.marker !== npc.marker)
          for (const fn of this.changes) fn(m.entity, npc);
      }),
      net.on(dialogueMessage, (m) => {
        this.talking = m.entity;
        for (const fn of this.dialogues) fn(m);
      }),
      net.on(closedMessage, (m) => {
        if (this.talking === m.entity) this.talking = 0;
        for (const fn of this.closings) fn(m.entity);
      }),
      net.on(refusedMessage, (m) => {
        for (const fn of this.refusals) fn(m.entity, m.messageKey);
      }),
      net.on(npcSay, (m) => {
        for (const fn of this.says) fn(m.entity, m.text, m.ms);
      }),
    );
  }

  get(entity: number): NpcState | undefined {
    return this.npcs.get(entity);
  }

  /**
   * A hit or a heal said an NPC's HP (combat's messages, which the game's fight code hears):
   * a guard's or an escort's bar follows. Anything that is not an NPC is ignored.
   */
  setHp(entity: number, hp: number, maxHp: number): void {
    const npc = this.npcs.get(entity);
    if (!npc || npc.maxHp === 0) return;
    npc.hp = hp;
    npc.maxHp = maxHp;
  }

  /** A guard that stood up again is whole (the server revives to full HP). */
  setWhole(entity: number): void {
    const npc = this.npcs.get(entity);
    if (npc && npc.maxHp > 0) npc.hp = npc.maxHp;
  }

  /** Whether an entity is an NPC the server named (shown or not). */
  has(entity: number): boolean {
    return this.npcs.has(entity);
  }

  get size(): number {
    return this.npcs.size;
  }

  /** Each known NPC, with no iterator (called every frame). */
  forEach(fn: (npc: NpcState, entity: number) => void): void {
    this.npcs.forEach(fn);
  }

  /**
   * The nearest NPC shown to the player within its talk range of (x, y), by where each is
   * drawn (`at`): its entity, or 0 when none is near; `distance` says how far it is. Called
   * every frame: it makes no objects.
   */
  nearest(
    x: number,
    y: number,
    at: (entity: number) => { x: number; y: number } | undefined,
  ): number {
    this.from.x = x;
    this.from.y = y;
    this.at = at;
    this.best = 0;
    this.distance = Infinity;
    this.npcs.forEach(this.consider);
    return this.best;
  }

  /** How far the NPC `nearest` found is. */
  distance = Infinity;
  private best = 0;
  private readonly from = { x: 0, y: 0 };
  private at: (entity: number) => { x: number; y: number } | undefined = () => undefined;
  private readonly consider = (npc: NpcState): void => {
    if (!npc.shown || !npc.talk) return;
    const p = this.at(npc.entity);
    if (!p) return;
    const d = Math.hypot(p.x - this.from.x, p.y - this.from.y);
    if (d <= npc.range && d < this.distance) {
      this.best = npc.entity;
      this.distance = d;
    }
  };

  /** Asks to speak to an NPC; the answer is a dialogue or a refusal. */
  talk(entity: number): void {
    this.net.send(talkMessage, { entity });
    this.net.flush();
  }

  /** Asks for a role button of the NPC the player speaks to (storage, a shop). */
  chooseRole(entity: number, role: string): void {
    this.net.send(roleMessage, { entity, role });
    this.net.flush();
    if (this.talking === entity) this.talking = 0;
  }

  /** The player closed the dialogue box. */
  close(entity: number): void {
    if (this.talking !== entity) return;
    this.talking = 0;
    this.net.send(closeMessage, { entity });
    this.net.flush();
  }

  /** An NPC came, or its look, marker or `shown` changed. */
  onChange(fn: (entity: number, npc: NpcState) => void): () => void {
    this.changes.add(fn);
    return () => this.changes.delete(fn);
  }

  onDialogue(fn: (d: DialogueView) => void): () => void {
    this.dialogues.add(fn);
    return () => this.dialogues.delete(fn);
  }

  /** The server ended the conversation (the player walked away, a map change). */
  onClosed(fn: (entity: number) => void): () => void {
    this.closings.add(fn);
    return () => this.closings.delete(fn);
  }

  onRefused(fn: (entity: number, messageKey: string) => void): () => void {
    this.refusals.add(fn);
    return () => this.refusals.delete(fn);
  }

  /** An NPC said a line over its head (its `say` lines): a string key, and how long it stays. */
  onSay(fn: (entity: number, text: string, ms: number) => void): () => void {
    this.says.add(fn);
    return () => this.says.delete(fn);
  }

  /**
   * Forgets what stayed out of the snapshot for `MISSED_SWEEPS` sweeps in a row (the
   * server tells which NPC an entity is once per sight).
   */
  sweep(present: (entity: number) => boolean): void {
    for (const [entity, npc] of this.npcs) {
      if (present(entity)) npc.missed = 0;
      else if (++npc.missed >= MISSED_SWEEPS) this.npcs.delete(entity);
    }
  }

  clear(): void {
    this.npcs.clear();
    this.talking = 0;
  }

  /** Stops listening (a new connection brings a new client). */
  dispose(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.changes.clear();
    this.dialogues.clear();
    this.closings.clear();
    this.refusals.clear();
    this.says.clear();
  }
}
