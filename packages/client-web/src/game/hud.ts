import { create } from 'zustand';
import type { GameClient, Input, KeyAction } from '@mmorpg/client-core';
import type { MessageDef } from '@mmorpg/sdk';
import {
  deathMessage,
  progressMessage,
  resourcesMessage,
  respawnRequest,
} from '@mmorpg/module-characters/client';
import {
  attackRefusedMessage,
  basicAttack,
  healedMessage,
  healthMessage,
  hitMessage,
  outOfAmmoMessage,
} from '@mmorpg/module-combat/client';
import {
  barMessage,
  castEnded,
  castReleased,
  castRefused,
  castSkill,
  castStarted,
  chargeStageMessage,
  cooldownMessage,
  HOTBAR_KINDS,
  hotbarMessage,
  masterRolledMessage,
  releaseCast,
  revivedNotice,
  setHotbarSlot,
  swapHotbarSlots,
} from '@mmorpg/module-skills/client';
import { t } from './api.js';
import { useInventory } from './inventory.js';
import { CRITICAL_MARK, type DamageNumbers, type NumberStyle } from './numbers.js';

/** The skill bar's slots on PC and their keys (owner, pc-layout-and-keys; B2.19b bindings). */
export const HOTBAR_KEYS = [
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'Digit5',
  'Digit6',
  'Digit7',
  'Digit8',
  'Digit9',
  'Digit0',
  'Minus',
  'Equal',
] as const;

/**
 * The skill bar's slots: three bars of five on a touch screen (B5.9k). The first twelve have
 * the PC keys above; the last three have no key until one is given in the Keys tab.
 */
export const HOTBAR_SLOTS = 15;

/**
 * The HUD's keys (B5.9): the basic attack and one action per skill bar slot, listed in the
 * settings window's Keys tab, where any key can take any of them. J attacks: Ctrl (the
 * classic) closes the tab with W in a browser, and Space clicks a focused button.
 */
export const HUD_ACTIONS: readonly KeyAction[] = [
  {
    id: 'attack',
    label: 'core.settings.action.attack',
    group: 'core.settings.group.game',
    keys: ['KeyJ'],
  },
  ...Array.from({ length: HOTBAR_SLOTS }, (_, i) => ({
    id: `hotbar.${i + 1}`,
    label: `core.settings.action.hotbar.${i + 1}`,
    group: 'core.settings.group.hotbar',
    keys: HOTBAR_KEYS[i] ? [HOTBAR_KEYS[i]] : [],
  })),
];

/** One bar of the HUD: a resource with its colour (characters' resource definitions). */
export interface HudBar {
  key: string;
  label: string;
  color: string;
  value: number;
  max: number;
  /** A class bar's icon (a content asset hash, or empty for a swatch in its colour, B5.12). */
  icon: string;
  /** Shown as a row of pips, one for each point of the maximum. */
  pips: boolean;
}

/** What the skill bar knows of a skill (skills' `skills.bar`). */
export interface HudSkill {
  skill: number;
  level: number;
  name: string;
  icon: string;
  resource: string;
  cost: number;
  costPercent: number;
  hpCost: number;
  cooldownMs: number;
  /** Charges at most (more than 1: the slot counts them). */
  charges: number;
  /** The time one charge takes to come back. */
  rechargeMs: number;
  group: string;
  /** 0 a press casts (and holding repeats), 1 hold to charge, 2 hold to channel. */
  hold: number;
  category: string;
}

export interface HudSlot {
  slot: number;
  kind: 'empty' | 'skill' | 'item';
  ref: number;
}

/** A cooldown running, on this page's clock (`performance.now`). */
export interface HudCooldown {
  readyAt: number;
  ms: number;
}

/**
 * A skill's charges as the server last said (page clock): how many were left, when the next
 * comes back (Infinity: all there), and how long each takes.
 */
export interface HudCharges {
  left: number;
  nextAt: number;
  rechargeMs: number;
}

/** Charges left now, counting those that came back since the server said (as it counts). */
export function chargesNow(c: HudCharges | undefined, max: number, now: number): number {
  if (!c) return max;
  let { left, nextAt } = c;
  while (left < max && nextAt <= now && c.rechargeMs > 0) {
    left++;
    nextAt += c.rechargeMs;
  }
  return Math.min(max, left);
}

/** When the next charge comes back, or Infinity when all are there. */
export function nextChargeAt(c: HudCharges | undefined, max: number, now: number): number {
  if (!c || c.rechargeMs <= 0) return Infinity;
  let { left, nextAt } = c;
  while (left < max && nextAt <= now) {
    left++;
    nextAt += c.rechargeMs;
  }
  return left >= max ? Infinity : nextAt;
}

export interface HudState {
  /** Resources in HUD order; HP's value and maximum from combat whenever it says. */
  bars: HudBar[];
  shield: number;
  dead: boolean;
  level: number;
  exp: number;
  expToNext: number;
  /** The death box: what the death cost, where it wakes, and when by itself (page clock). */
  death: { expLost: number; place: string; autoAt: number | null } | null;
  slots: HudSlot[];
  /** How many slots the hotbar has (the server's `hotbarSlots`); 0 until it says. */
  hotbarSize: number;
  skills: Record<number, HudSkill>;
  cooldowns: Record<number, HudCooldown>;
  groups: Record<string, HudCooldown>;
  /** Skills with more than one charge: what the server said of them last. */
  charges: Record<number, HudCharges>;
  /** A charge or channel held now (its slot lights). */
  holding: number;
  /** The stage a held charge has reached (B5.11): its skill, the stage and how many there are. */
  charge: { skill: number; stage: number; stages: number } | null;
  /** The player's target for the target panel (targeting, B5.5), its HP kept by hits. */
  target: HudTarget | null;
  set(change: Partial<Omit<HudState, 'set'>>): void;
}

/** The target panel's target: its level, relation colour and HP. */
export interface HudTarget {
  entity: number;
  relation: string;
  color: number;
  level: number;
  hp: number;
  maxHp: number;
  /**
   * Whether the game shows the target panel (targeting's `targetPanel`, off by default:
   * owner, 14 November, the monster's own name and HP bar already show).
   */
  panel: boolean;
}

const EMPTY = {
  bars: [] as HudBar[],
  shield: 0,
  dead: false,
  level: 0,
  exp: 0,
  expToNext: 0,
  death: null,
  slots: [] as HudSlot[],
  hotbarSize: 0,
  skills: {},
  cooldowns: {},
  groups: {},
  charges: {},
  holding: 0,
  charge: null as { skill: number; stage: number; stages: number } | null,
  target: null,
};

/** The HUD's store: what the bars, the skill bar and the death box show (B5.9). */
export const useHud = create<HudState>((set) => ({
  ...EMPTY,
  set: (change) => set(change),
}));

const hud = () => useHud.getState();

/** What a cast needs from the world: the way the player faces and the snapshot tick. */
export type Aim = () => { facing: number; tick: number };

/** A skill bar key held down: its cast repeats while held (owner, combat-fight-rhythm). */
interface Held {
  /** The skill bar slot, the key's place in `held`. */
  slot: number;
  skill: number;
  /** A cast was sent and its answer has not come. */
  waiting: boolean;
  sentAt: number;
  /** Not before this (a cooldown, a busy caster). */
  nextAt: number;
  /** A cast went out for this press. */
  sent: boolean;
  /** Let go before the cast gap allowed its first cast: it casts once, then stops. */
  once: boolean;
}

/** How long an answer to a cast may take before the key tries again. */
const ANSWER_MS = 1500;
/** The wait after `busy` (still casting) before trying again. */
const BUSY_MS = 80;
/**
 * The least time between two casts a held key sends (`skills.cast` allows 10 a second): a
 * skill that ends in the tick it starts would otherwise go out every tick, run past the
 * limit and be dropped (a stall, and a protocol violation each time). One gap for all keys.
 */
export const CAST_GAP_MS = 100;

/**
 * The HUD's side of the game (B5.9): it keeps what the server says of the player's own HP,
 * MP, EXP, level, death and skill bar (into `useHud`), puts the numbers of every hit and
 * heal on screen, and turns the skill bar's keys into casts: a press casts, holding repeats
 * at the server's pace (the main attack: no cooldown, MP each time), a charged or channelled
 * skill is let go as the key is. The server decides everything; this asks and shows.
 */
export class Hud {
  private client: GameClient | undefined;
  private readonly listening: (() => void)[] = [];
  private readonly keys: (() => void)[] = [];
  private you = 0;
  private readonly held = new Map<number, Held>();
  /** When the last cast went out (page clock), for `CAST_GAP_MS`. */
  private castAt = -Infinity;
  private readonly drawnAt = { x: 0, y: 0, z: 0 };
  /**
   * How an item on the skill bar is used (a potion: instant, owner combat-potions), by its
   * slot key or its touch button (B5.9c): inventory's item use (B6.3), set as the player
   * enters the world.
   */
  private itemUse: ((item: number) => void) | undefined;

  constructor(
    private readonly input: Input,
    private readonly numbers: DamageNumbers,
    private readonly aim: Aim,
    /** Where each entity is drawn now, for its numbers. */
    private readonly where: (entity: number) => { x: number; y: number; z: number } | undefined,
    private readonly notice: (text: string) => void,
  ) {}

  /**
   * Listens on a new connection (before it connects: messages must be known to decode).
   * The newest connection is the one heard; a rejoin's replaces the last.
   */
  attach(client: GameClient): void {
    this.detach();
    this.client = client;
    const on = <T>(def: MessageDef<T>, fn: (m: T) => void) =>
      this.listening.push(client.on(def, (m) => this.client === client && fn(m)));
    on(healthMessage, (m) => this.health(m));
    on(resourcesMessage, (m) => this.resources(m.resources));
    on(progressMessage, (m) => hud().set({ level: m.level, exp: m.exp, expToNext: m.expToNext }));
    on(deathMessage, (m) =>
      hud().set({
        death: {
          expLost: m.expLost,
          place: m.place,
          autoAt: m.autoMs > 0 ? performance.now() + m.autoMs : null,
        },
      }),
    );
    on(hitMessage, (m) => {
      this.hit(m);
      this.targetHp(m.target, m.hp, m.maxHp);
    });
    // A shot with no ammo left: say so ("No arrows."), named from what the bag last said.
    on(outOfAmmoMessage, (m) => {
      const held = useInventory.getState().state?.ammo;
      const name = held && held.ammo === m.ammo ? t(held.name) : '';
      this.notice(
        t('combat.error.no_ammo', { ammo: (name || t('combat.ammo.generic')).toLowerCase() }),
      );
    });
    // An attack with no enemy to swing at (B5.5b): the server says why, once in a while.
    on(attackRefusedMessage, (m) =>
      this.notice(t(m.reason === 1 ? 'combat.error.too_far' : 'combat.error.no_target')),
    );
    on(healedMessage, (m) => {
      this.show(m.target, `+${m.amount}`, 'heal');
      this.targetHp(m.target, m.hp, m.maxHp);
    });
    on(hotbarMessage, (m) =>
      hud().set({
        hotbarSize: m.size,
        slots: m.slots.map((s) => ({
          slot: s.slot,
          kind: HOTBAR_KINDS[s.kind] ?? 'empty',
          ref: s.ref,
        })),
      }),
    );
    on(barMessage, (m) =>
      hud().set({ skills: Object.fromEntries(m.skills.map((s) => [s.skill, s])) }),
    );
    on(cooldownMessage, (m) => this.cooldown(m));
    on(castStarted, (m) => {
      if (m.caster !== this.you) return;
      for (const h of this.held.values()) if (h.skill === m.skill) h.sentAt = performance.now();
    });
    on(chargeStageMessage, (m) => hud().set({ charge: m }));
    on(castReleased, (m) => {
      if (m.caster === this.you && hud().charge) hud().set({ charge: null });
    });
    on(castEnded, (m) => {
      if (m.caster !== this.you) return;
      if (hud().charge) hud().set({ charge: null });
      for (const h of this.held.values()) {
        if (h.skill !== m.skill) continue;
        h.waiting = false;
        h.nextAt = Math.max(h.nextAt, performance.now());
      }
    });
    on(castRefused, (m) => this.refused(m));
    // A revive worked (B5.13): the one who cast it and the one woken both hear. The body
    // itself stands up on combat's `combat.revived` (fight.ts).
    on(revivedNotice, (m) =>
      this.notice(
        t(m.role === 0 ? 'skills.revive.done' : 'skills.revive.woken', {
          name: m.name,
          skill: t(m.skillName),
        }),
      ),
    );
    // A mastery book's roll (B6.3): raised, or used up for nothing.
    on(masterRolledMessage, (m) =>
      this.notice(
        t(m.raised ? 'skills.master.raised' : 'skills.master.failed', {
          name: t(m.name),
          master: m.master,
        }),
      ),
    );
  }

  /** Stops listening (leaving the world). */
  detach(): void {
    for (const stop of this.listening.splice(0)) stop();
    this.client = undefined;
  }

  /** The target the server says (targeting), or none: the target panel shows it. */
  setTarget(t: (Omit<HudTarget, 'entity'> & { target: number }) | null): void {
    if (!t || t.target === 0 || t.relation === 'none') {
      if (hud().target !== null) hud().set({ target: null });
      return;
    }
    hud().set({
      target: {
        entity: t.target,
        relation: t.relation,
        color: t.color,
        level: t.level,
        hp: t.hp,
        maxHp: t.maxHp,
        panel: t.panel,
      },
    });
  }

  /** A hit or a heal on the target moves its bar. */
  private targetHp(entity: number, hp: number, maxHp: number): void {
    const target = hud().target;
    if (target?.entity !== entity || (target.hp === hp && target.maxHp === maxHp)) return;
    hud().set({ target: { ...target, hp, maxHp } });
  }

  /** The player's own entity, once in the world: numbers on it are damage taken. */
  setYou(entity: number): void {
    this.you = entity;
  }

  /** The skill bar's keys and the attack key work, until `unbind`. */
  bind(): void {
    this.unbind();
    this.keys.push(this.input.onPress('attack', () => this.attack()));
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      this.keys.push(this.input.onPress(`hotbar.${i + 1}`, () => this.press(i)));
      this.keys.push(this.input.onRelease(`hotbar.${i + 1}`, () => this.release(i)));
    }
  }

  unbind(): void {
    for (const stop of this.keys.splice(0)) stop();
    this.held.clear();
  }

  /** Leaving the world: the HUD forgets everything. */
  reset(): void {
    this.unbind();
    this.detach();
    this.you = 0;
    this.numbers.clear();
    hud().set({ ...EMPTY });
  }

  private send<T>(def: MessageDef<T>, payload: T): boolean {
    if (!this.client) return false;
    try {
      this.client.send(def, payload);
      this.client.flush();
      return true;
    } catch {
      // The server runs without that module (no combat, no skills): nothing to ask.
      return false;
    }
  }

  private health(m: { hp: number; maxHp: number; shield: number; dead: boolean }): void {
    const s = hud();
    const bars = withBar(s.bars, 'hp', m.hp, m.maxHp);
    hud().set({ bars, shield: m.shield, dead: m.dead, ...(m.dead ? {} : { death: null }) });
    if (m.dead) this.held.clear();
  }

  private resources(
    list: {
      key: string;
      label: string;
      color: string;
      slot: number;
      value: number;
      max: number;
      icon: string;
      pips: boolean;
    }[],
  ): void {
    const bars = [...list]
      .sort((a, b) => a.slot - b.slot || a.key.localeCompare(b.key))
      .map((r) => ({
        key: r.key,
        label: r.label,
        color: r.color,
        value: r.value,
        max: r.max,
        icon: r.icon,
        pips: r.pips,
      }));
    hud().set({ bars });
  }

  private hit(m: {
    source: number;
    target: number;
    amount: number;
    critical: boolean;
    missed: boolean;
    blocked: boolean;
    absorbed: number;
    hit: boolean;
  }): void {
    if (m.missed) return this.show(m.target, t('combat.number.miss'), 'miss');
    if (m.blocked) return this.show(m.target, t('combat.number.block'), 'block');
    const amount = m.amount + m.absorbed;
    const taken = m.target === this.you && this.you !== 0;
    const style: NumberStyle = taken
      ? m.critical && m.hit
        ? 'taken_critical'
        : 'taken'
      : !m.hit
        ? 'dot'
        : m.critical
          ? 'critical'
          : 'normal';
    // A critical is told apart by its mark and its pop (the numbers layer decides the pop).
    const marked = style === 'critical' || style === 'taken_critical';
    this.show(m.target, marked ? `${amount}${CRITICAL_MARK}` : String(amount), style);
  }

  private show(target: number, text: string, style: NumberStyle): void {
    const at = this.where(target);
    if (!at) return;
    this.drawnAt.x = at.x;
    this.drawnAt.y = at.y;
    this.drawnAt.z = at.z;
    this.numbers.show(target, this.drawnAt, text, style);
  }

  private cooldown(m: {
    skill: number;
    readyMs: number;
    charges: number;
    rechargeMs: number;
    group: string;
    groupMs: number;
  }): void {
    const now = performance.now();
    const s = hud();
    const change: Partial<HudState> = {
      cooldowns: { ...s.cooldowns, [m.skill]: { readyAt: now + m.readyMs, ms: m.readyMs } },
    };
    if (m.group && m.groupMs > 0) {
      change.groups = { ...s.groups, [m.group]: { readyAt: now + m.groupMs, ms: m.groupMs } };
    }
    const info = s.skills[m.skill];
    if (info && info.charges > 1) {
      change.charges = {
        ...s.charges,
        [m.skill]: {
          left: m.charges,
          nextAt: m.rechargeMs > 0 ? now + m.rechargeMs : Infinity,
          rechargeMs: info.rechargeMs,
        },
      };
    }
    s.set(change);
  }

  private refused(m: {
    skill: number;
    messageKey: string;
    params: { key: string; value: string }[];
    ms: number;
  }): void {
    const now = performance.now();
    let repeating = false;
    for (const [slot, h] of this.held) {
      if (h.skill !== m.skill) continue;
      h.waiting = false;
      if (m.messageKey === 'skills.error.busy') {
        h.nextAt = now + BUSY_MS;
        repeating = true;
      } else if (m.messageKey === 'skills.error.cooldown') {
        h.nextAt = now + Math.max(BUSY_MS, m.ms);
        repeating = true;
      } else {
        // Out of MP, the wrong weapon, nobody in range: the key stops until pressed again.
        this.held.delete(slot);
      }
    }
    // A repeat's wait says nothing; any other refusal says why.
    if (repeating) return;
    const params = Object.fromEntries(m.params.map((p) => [p.key, p.value]));
    this.notice(t(m.messageKey, params));
  }

  /** The basic attack (B5.1), the way the player faces. */
  attack(): void {
    if (hud().dead) return;
    const { facing, tick } = this.aim();
    this.send(basicAttack, { tick, facing });
  }

  /** What uses an item on the skill bar (inventory's item use, B6.3), or none. */
  setItemUse(use: ((item: number) => void) | undefined): void {
    this.itemUse = use;
  }

  /** A skill bar key went down: a cast, or a hold that repeats or charges; an item is used. */
  press(index: number): void {
    const s = hud();
    if (s.dead) return;
    const slot = s.slots.find((x) => x.slot === index);
    if (slot?.kind === 'item') {
      this.itemUse?.(slot.ref);
      return;
    }
    if (!slot || slot.kind !== 'skill') return;
    const skill = s.skills[slot.ref];
    if (skill?.category === 'passive') return;
    if (skill && skill.hold > 0) {
      // Charged and channelled skills are held and let go (B5.4c).
      if (this.cast(slot.ref)) s.set({ holding: slot.ref });
      return;
    }
    // Toggles and buffs cast once a press; attacks repeat while held.
    if (skill && skill.category !== 'active') {
      this.cast(slot.ref);
      return;
    }
    const h: Held = {
      slot: index,
      skill: slot.ref,
      waiting: false,
      sentAt: 0,
      nextAt: 0,
      sent: false,
      once: false,
    };
    this.held.set(index, h);
    this.attempt(h, performance.now());
  }

  /**
   * A skill bar key went up: a charge or channel is let go; a repeat stops. A quick tap whose
   * cast waits only on the cast gap (another key cast just now) still casts, once.
   */
  release(index: number): void {
    const h = this.held.get(index);
    if (h && !h.sent && h.nextAt - performance.now() <= CAST_GAP_MS) h.once = true;
    else this.held.delete(index);
    const s = hud();
    const slot = s.slots.find((x) => x.slot === index);
    if (!slot || slot.kind !== 'skill' || s.holding !== slot.ref) return;
    s.set({ holding: 0 });
    const { facing, tick } = this.aim();
    this.send(releaseCast, { skill: slot.ref, tick, facing });
  }

  private cast(skill: number): boolean {
    const { facing, tick } = this.aim();
    const sent = this.send(castSkill, { skill, tick, facing });
    if (sent) this.castAt = performance.now();
    return sent;
  }

  /**
   * Casts a held skill when its cooldown (and its group's) allows, and never sooner than
   * `CAST_GAP_MS` after the last cast of any key.
   */
  private attempt(h: Held, now: number): void {
    const s = hud();
    const info = s.skills[h.skill];
    const ready = Math.max(
      s.cooldowns[h.skill]?.readyAt ?? 0,
      info?.group ? (s.groups[info.group]?.readyAt ?? 0) : 0,
      this.castAt + CAST_GAP_MS,
    );
    if (now < ready) {
      h.nextAt = ready;
      return;
    }
    h.waiting = this.cast(h.skill);
    h.sentAt = now;
    h.sent = true;
    // A tap let go before its cast: that cast was all it asked for.
    if (h.once && this.held.get(h.slot) === h) this.held.delete(h.slot);
  }

  /** Puts a skill (or an item) in a slot, or empties it (kind `empty`): the server answers. */
  setSlot(slot: number, kind: HudSlot['kind'], ref: number): void {
    this.send(setHotbarSlot, { slot, kind: HOTBAR_KINDS.indexOf(kind), ref });
  }

  /**
   * Two slots change places (dragging one onto the other): one message, and the server
   * moves what is stored there (never what a form shows) in one step.
   */
  swap(a: number, b: number): void {
    if (a === b) return;
    this.send(swapHotbarSlots, { a, b });
  }

  /** The death box's button: wake up (the server says where). */
  respawn(): void {
    this.send(respawnRequest, undefined);
  }

  /**
   * One frame: a held key casts again when the server allows. One key a frame at most, the
   * one that cast longest ago first, so keys held together take turns.
   */
  update(): void {
    if (this.held.size === 0) return;
    const now = performance.now();
    let next: Held | undefined;
    for (const h of this.held.values()) {
      if (h.waiting && now - h.sentAt > ANSWER_MS) h.waiting = false;
      if (h.waiting || now < h.nextAt) continue;
      if (!next || h.sentAt < next.sentAt) next = h;
    }
    if (next) this.attempt(next, now);
  }
}

/** The bars with one resource's value and maximum changed (or added, for HP). */
function withBar(bars: HudBar[], key: string, value: number, max: number): HudBar[] {
  if (!bars.some((b) => b.key === key)) {
    return [{ key, label: '', color: '#e5484d', value, max, icon: '', pips: false }, ...bars];
  }
  return bars.map((b) => (b.key === key ? { ...b, value, max } : b));
}
