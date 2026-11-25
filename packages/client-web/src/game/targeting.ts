import type { Input, KeyAction } from '@mmorpg/client-core';
import { TargetRing, type RingRelation } from '@mmorpg/render-core';
import { pickTarget, type TargetClient, type TargetState } from '@mmorpg/module-targeting/client';
import type { Stage } from '../render/stage.js';
import { t } from './api.js';
import { entityInDirection } from './pad-target.js';

/**
 * The target keys (design 8.2; B2.19b's key bindings): the next and the previous enemy
 * nearby, and clearing the target. They show in the settings window's Keys tab.
 */
export const TARGET_ACTIONS: readonly KeyAction[] = [
  {
    id: 'target.cycle',
    label: 'core.settings.action.target_cycle',
    group: 'core.settings.group.target',
    keys: ['Tab'],
  },
  {
    id: 'target.cycle_back',
    label: 'core.settings.action.target_cycle_back',
    group: 'core.settings.group.target',
    keys: [],
  },
  {
    id: 'target.clear',
    label: 'core.settings.action.target_clear',
    group: 'core.settings.group.target',
    keys: ['Backquote'],
  },
];

/** A press that moved less than this (CSS pixels) and was this short is a tap, not a drag. */
const TAP_PX = 12;
const TAP_MS = 700;
/** A finger held still this long (ms) on a body is a long press: its menu, no tap. */
const HOLD_MS = 500;
/**
 * Ground pixels around a body that still pick it (design 8.2: generous), and how far north
 * of its feet a standing sprite's middle lands on the ground as the tilted camera sees it.
 */
const PICK = { radius: 28, lift: 20 };

/** Each drawn entity and where it is drawn now (the world's map, updated in place). */
export type Drawn = ReadonlyMap<number, { x: number; y: number; z: number }>;

/**
 * The player's target on screen (B5.5): a tap or a click picks what is under it (or empty
 * ground), the target keys cycle and clear, and the selection oval is drawn under the target
 * the server says, in its relation's colour and the player's ring style. The server decides
 * everything; this only asks and shows.
 */
export class Targeting {
  readonly ring = new TargetRing();
  private client: TargetClient | undefined;
  private stopClient: (() => void) | undefined;
  private readonly stops: (() => void)[] = [];
  private shown = false;
  /**
   * Each finger or button down on the game, by pointer: a tap is one alone that lifts soon
   * where it went down; two at once are a pinch (B5.9c), never a tap.
   */
  private readonly down = new Map<
    number,
    { x: number; y: number; at: number; many: boolean; held?: boolean; timer?: number }
  >();
  /**
   * The touch attack button asked for the nearest enemy (B5.9c): the next answer names it,
   * and it is chosen to keep hitting; "nobody near" says nothing then.
   */
  private engaging = false;
  /**
   * A friendly player a tap asked the server to select, until it answers (B5.5b): when the
   * answer refuses (too far, down) the player menu opens instead, as it did before a tap
   * selected friends, and a second tap before the answer opens it at once.
   */
  friendTap: { entity: number; at: { x: number; y: number } } | undefined;
  /** Opens the menu of a friendly player whose selection was refused. */
  onFriendRefused: ((entity: number, at: { x: number; y: number }) => void) | undefined;
  /**
   * A long press or a right click on a body (B5.5b): the menu of a friendly player opens
   * there, with no target asked for and the target as it was. True when it took the press.
   */
  onMenu: ((entity: number, at: { x: number; y: number }) => boolean) | undefined;
  /** The entity the last tap asked for (0: empty ground); undefined before any (tests). */
  tapped: number | undefined;
  /**
   * A tap on an entity another part of the game handles (an NPC: the player speaks to it,
   * B6.6): true when it took the tap, so no target is asked for. Taps reach it even when
   * the server runs without targeting.
   */
  onPick: ((entity: number, at: { x: number; y: number }) => boolean) | undefined;
  /**
   * What is drawn outside the character layers (B6.8: events drawn as objects): the entity
   * under a ground point, or 0. Asked before the bodies; `onPick` hears what it gives.
   */
  pickExtra: ((point: { x: number; y: number }) => number) | undefined;

  constructor(
    private readonly stage: Stage,
    private readonly input: Input,
    private readonly notice: (text: string) => void,
  ) {
    stage.scene.add(this.ring.group);
  }

  /** The connection's target client (a rejoin brings a new one); undefined: no targeting. */
  use(client: TargetClient | undefined): void {
    this.stopClient?.();
    this.stopClient = undefined;
    this.client = client;
    this.shown = false;
    this.ring.hide();
    if (!client) return;
    this.stopClient = client.onChange((s) => this.changed(s));
    if (client.current.target !== 0) this.changed(client.current);
  }

  /** The target as the server last said it; undefined without targeting. */
  /** Chooses a body as the target, as a tap on it does (a friend's tap, B5.5b). */
  select(entity: number): void {
    this.client?.select(entity);
  }

  get current(): Readonly<TargetState> | undefined {
    return this.client?.current;
  }

  /** How many answers the server sent on this connection (each request gets one). */
  get answers(): number {
    return this.client?.received ?? 0;
  }

  private changed(s: TargetState): void {
    this.shown = s.target !== 0 && s.relation !== 'none';
    if (this.shown) this.ring.show(s.relation as RingRelation, s.color, s.radius);
    else this.ring.hide();
    const engaging = this.engaging;
    this.engaging = false;
    if (engaging && !s.messageKey && s.relation === 'enemy' && !s.attacking) {
      this.client?.select(s.target);
    }
    // A friend a tap could not select (too far, down) gets the player menu instead.
    const friend = this.friendTap;
    this.friendTap = undefined;
    if (
      friend &&
      (s.messageKey === 'targeting.error.far' || s.messageKey === 'targeting.error.dead')
    ) {
      this.onFriendRefused?.(friend.entity, friend.at);
      return;
    }
    // An attack with nobody near is only a swing at the air.
    if (engaging && s.messageKey === 'targeting.error.none_near') return;
    // A refused tap or a lost target says why; a target that died needs no words.
    if (s.messageKey && s.messageKey !== 'targeting.lost.dead') this.notice(t(s.messageKey));
  }

  /**
   * The touch attack button (B5.9c; owner, combat-targeting-input: "tap a target, it keeps
   * attacking"): the chosen enemy is hit again until it dies or the player walks away, and
   * with no enemy chosen the nearest one is (the cycle key's choice). One request; the
   * server keeps hitting at its own pace, so a held button sends nothing more.
   */
  engage(): void {
    const client = this.client;
    if (!client) return;
    const s = client.current;
    if (s.target !== 0 && s.relation === 'enemy') {
      if (!s.attacking) client.select(s.target);
      return;
    }
    this.engaging = true;
    client.cycle(false);
  }

  /**
   * Taps and clicks on the game pick a target among `entities` (where each is drawn), on
   * the ground at the height `groundZ` gives; the target keys work. Until `unbind`.
   */
  bind(entities: ReadonlyMap<number, { x: number; y: number }>, groundZ: () => number): void {
    this.unbind();
    const canvas = this.stage.canvas;
    const onDown = (e: PointerEvent) => {
      // A right click is the menu's (B5.5b); the context-menu event below opens it.
      if (e.button !== 0) return;
      // A second finger on the game makes both a pinch.
      const many = this.down.size > 0;
      for (const d of this.down.values()) d.many = true;
      const d = { x: e.clientX, y: e.clientY, at: performance.now(), many } as {
        x: number;
        y: number;
        at: number;
        many: boolean;
        held?: boolean;
        timer?: number;
      };
      this.down.set(e.pointerId, d);
      // A finger held still on a body is a long press (the browser's own menu event is not
      // sent by every phone).
      if (e.pointerType === 'touch' && !many) {
        const at = { x: e.clientX, y: e.clientY };
        d.timer = window.setTimeout(() => {
          d.timer = undefined;
          if (d.many || !this.down.has(e.pointerId)) return;
          if (this.holdAt(at.x, at.y, entities, groundZ())) d.held = true;
        }, HOLD_MS);
      }
    };
    const onMove = (e: PointerEvent) => {
      const d = this.down.get(e.pointerId);
      if (d?.timer !== undefined && Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_PX) {
        clearTimeout(d.timer);
        d.timer = undefined;
      }
    };
    const onContext = (e: MouseEvent) => {
      if (this.holdAt(e.clientX, e.clientY, entities, groundZ())) e.preventDefault();
    };
    const onUp = (e: PointerEvent) => {
      const d = this.down.get(e.pointerId);
      this.down.delete(e.pointerId);
      if (d?.timer !== undefined) clearTimeout(d.timer);
      if (!d || d.many || d.held) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_PX) return;
      if (performance.now() - d.at > TAP_MS) return;
      this.tap(e.clientX, e.clientY, entities, groundZ());
    };
    // A finger the system took (a gesture) is no tap.
    const onCancel = (e: PointerEvent) => {
      const d = this.down.get(e.pointerId);
      if (d?.timer !== undefined) clearTimeout(d.timer);
      this.down.delete(e.pointerId);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('contextmenu', onContext);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    this.stops.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('contextmenu', onContext);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
    });
    this.stops.push(this.input.onPress('target.cycle', () => this.client?.cycle(false)));
    this.stops.push(this.input.onPress('target.cycle_back', () => this.client?.cycle(true)));
    this.stops.push(this.input.onPress('target.clear', () => this.client?.clear()));
    // The touch attack button's (B5.9c): no key has it.
    this.stops.push(this.input.onPress('target.engage', () => this.engage()));
  }

  unbind(): void {
    for (const stop of this.stops.splice(0)) stop();
    for (const d of this.down.values()) if (d.timer !== undefined) clearTimeout(d.timer);
    this.down.clear();
    this.engaging = false;
  }

  /**
   * A tap at a point of the page (design 8.2: a ray onto the ground plane): the entity
   * whose body is there is asked for, or empty ground (0), which the server clears the target
   * on by default. A tap on the target already chosen clears it (owner, 14 November). Gives
   * the entity tapped.
   */
  tap(
    clientX: number,
    clientY: number,
    entities: ReadonlyMap<number, { x: number; y: number }>,
    z: number,
  ): number {
    if (!this.client && !this.onPick) return 0;
    const rect = this.stage.canvas.getBoundingClientRect();
    const ndc = {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1),
    };
    const point = this.stage.view.pick(ndc, z);
    const extra = point ? (this.pickExtra?.(point) ?? 0) : 0;
    if (extra !== 0 && this.onPick?.(extra, { x: clientX, y: clientY })) {
      this.tapped = extra;
      return extra;
    }
    const entity = point ? pickTarget(point, entities, PICK) : 0;
    this.tapped = entity;
    if (entity !== 0 && this.onPick?.(entity, { x: clientX, y: clientY })) return entity;
    if (entity !== 0 && entity === this.client?.current.target) this.client.clear();
    else this.client?.select(entity);
    return entity;
  }

  /**
   * A long press or a right click at a point of the page (B5.5b): the body there, when
   * `onMenu` takes it (a friendly player's menu opens). Nothing is selected and the target
   * stays. True when it was taken.
   */
  holdAt(
    clientX: number,
    clientY: number,
    entities: ReadonlyMap<number, { x: number; y: number }>,
    z: number,
  ): boolean {
    if (!this.onMenu) return false;
    const rect = this.stage.canvas.getBoundingClientRect();
    const ndc = {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1),
    };
    const point = this.stage.view.pick(ndc, z);
    const entity = point ? pickTarget(point, entities, PICK) : 0;
    return entity !== 0 && this.onMenu(entity, { x: clientX, y: clientY });
  }

  /**
   * The controller's cursor (B5.9g): the right stick moves the target to the nearest monster,
   * NPC or player drawn that way from the target now (else from the player). Nothing that
   * way leaves the target as it is. The server still decides what can be chosen.
   */
  cursor(
    x: number,
    y: number,
    entities: ReadonlyMap<number, { x: number; y: number }>,
    you: number,
    self: { x: number; y: number } | undefined,
  ): void {
    const client = this.client;
    if (!client) return;
    const current = client.current.target;
    const from = (current !== 0 ? entities.get(current) : undefined) ?? self;
    if (!from) return;
    const next = entityInDirection(from, { x, y }, entities, new Set([you, current]));
    if (next !== 0) client.select(next);
  }

  /** The player's ring style (`comfort.target_rings`), at once. */
  setStyle(style: string): void {
    this.ring.setStyle(style);
  }

  /**
   * One frame: the oval follows its target where its body is drawn (`drawn`, read, not
   * built); a target not drawn (not seen yet) has no oval.
   */
  update(dtMs: number, drawn: Drawn): void {
    const target = this.shown ? (this.client?.current.target ?? 0) : 0;
    const at = target !== 0 ? drawn.get(target) : undefined;
    this.ring.group.visible = at !== undefined;
    if (!at) return;
    this.ring.place(at.x, at.y, at.z);
    this.ring.update(dtMs);
  }

  dispose(): void {
    this.unbind();
    this.use(undefined);
    this.stage.scene.remove(this.ring.group);
    this.ring.dispose();
  }
}
