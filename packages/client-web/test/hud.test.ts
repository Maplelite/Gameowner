import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScriptedInput, type GameClient } from '@mmorpg/client-core';
import type { MessageDef } from '@mmorpg/sdk';
import { resourcesMessage } from '@mmorpg/module-characters/client';
import { healedMessage, healthMessage, hitMessage } from '@mmorpg/module-combat/client';
import {
  barMessage,
  castEnded,
  castRefused,
  castReleased,
  chargeStageMessage,
  cooldownMessage,
  hotbarMessage,
} from '@mmorpg/module-skills/client';
import {
  CAST_GAP_MS,
  chargesNow,
  Hud,
  nextChargeAt,
  useHud,
  type HudSkill,
} from '../src/game/hud.js';
import type { DamageNumbers, NumberStyle } from '../src/game/numbers.js';

/**
 * The HUD's side of the game (B5.9) with a fake connection and a fake clock: how held skill
 * keys pace their casts, how cooldowns and refusals hold them, which style each number
 * shows, the charges counted, and the drag's one swap message.
 */

/** A connection that records what is sent and delivers what the test says the server says. */
class FakeClient {
  readonly sent: { name: string; payload: unknown; at: number }[] = [];
  private readonly handlers = new Map<string, Set<(m: unknown) => void>>();
  on<T>(def: MessageDef<T>, fn: (m: T) => void): () => void {
    const set = this.handlers.get(def.name) ?? new Set();
    set.add(fn as (m: unknown) => void);
    this.handlers.set(def.name, set);
    return () => void set.delete(fn as (m: unknown) => void);
  }
  send<T>(def: MessageDef<T>, payload: T): void {
    this.sent.push({ name: def.name, payload, at: clock });
  }
  flush(): void {}
  emit<T>(def: MessageDef<T>, m: T): void {
    for (const fn of [...(this.handlers.get(def.name) ?? [])]) fn(m);
  }
  casts(): { skill: number; at: number }[] {
    return this.sent
      .filter((s) => s.name === 'skills.cast')
      .map((s) => ({ skill: (s.payload as { skill: number }).skill, at: s.at }));
  }
}

let clock = 0;
let client: FakeClient;
let input: ScriptedInput;
let hud: Hud;
const shown: { target: number; text: string; style: NumberStyle }[] = [];
const notices: string[] = [];
const ME = 1;

const skill = (id: number, more: Partial<HudSkill> = {}): HudSkill => ({
  skill: id,
  level: 1,
  name: '',
  icon: '',
  resource: 'mp',
  cost: 10,
  costPercent: 0,
  hpCost: 0,
  cooldownMs: 0,
  charges: 1,
  rechargeMs: 0,
  group: '',
  hold: 0,
  category: 'active',
  ...more,
});

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  shown.length = 0;
  notices.length = 0;
  client = new FakeClient();
  input = new ScriptedInput();
  const numbers = {
    show: (target: number, _at: unknown, text: string, style: NumberStyle) =>
      void shown.push({ target, text, style }),
    clear: () => {},
  } as unknown as DamageNumbers;
  hud = new Hud(
    input,
    numbers,
    () => ({ facing: 3, tick: 7 }),
    () => ({ x: 0, y: 0, z: 0 }),
    (text) => void notices.push(text),
  );
  hud.attach(client as unknown as GameClient);
  hud.setYou(ME);
  hud.bind();
  client.emit(hotbarMessage, {
    slots: [
      { slot: 0, kind: 1, ref: 5 },
      { slot: 1, kind: 1, ref: 6 },
      { slot: 2, kind: 1, ref: 8 },
    ],
    size: 12,
  });
  client.emit(barMessage, {
    skills: [skill(5), skill(6), skill(8, { charges: 3, rechargeMs: 2000, cooldownMs: 0 })],
  });
});

afterEach(() => {
  hud.reset();
  vi.restoreAllMocks();
});

/**
 * Plays `ms` of frames (16 ms each): the server ends every cast in the tick it starts (a
 * skill with no windup, active time or recovery), as fast as the client sends them.
 */
function play(ms: number, answer = true): void {
  for (let t = 0; t < ms; t += 16) {
    clock += 16;
    const before = client.casts().length;
    hud.update();
    if (!answer) continue;
    for (const c of client.casts().slice(before)) {
      client.emit(castEnded, { caster: ME, skill: c.skill, cancelled: false });
    }
  }
}

const gaps = (casts: { at: number }[]) => casts.slice(1).map((c, i) => c.at - casts[i]!.at);

describe('the skill bar keys (B5.9)', () => {
  it('reaches the fifteenth slot: an item in slot 14 is used by hotbar.15 (B5.9k)', () => {
    const used: number[] = [];
    hud.setItemUse((item) => void used.push(item));
    client.emit(hotbarMessage, { slots: [{ slot: 14, kind: 2, ref: 77 }], size: 15 });
    input.press('hotbar.15');
    expect(used).toEqual([77]);
  });

  it('a held key repeats no faster than the server allows, even when each cast ends at once; two keys share the pace', () => {
    input.press('hotbar.1');
    expect(client.casts()).toHaveLength(1);
    // The castEnded of each cast comes at once: still one cast per CAST_GAP_MS at most.
    client.emit(castEnded, { caster: ME, skill: 5, cancelled: false });
    play(2000);
    const one = client.casts();
    expect(Math.min(...gaps(one))).toBeGreaterThanOrEqual(CAST_GAP_MS);
    // Close to ten a second (a frame is 16 ms): it does repeat, at the limit's pace, and the
    // limit's burst is never needed.
    expect(one.length).toBeGreaterThanOrEqual(17);
    expect(one.length).toBeLessThanOrEqual(1 + 2000 / CAST_GAP_MS);

    // A second key held as well: the two together keep to the same pace.
    input.press('hotbar.2');
    const from = client.casts().length;
    play(2000);
    const both = client.casts().slice(from - 1);
    expect(Math.min(...gaps(both))).toBeGreaterThanOrEqual(CAST_GAP_MS);
    expect(both.length - 1).toBeLessThanOrEqual(2000 / CAST_GAP_MS + 1);
    // They take turns: neither key starves the other.
    const counts = [5, 6].map((id) => both.filter((c) => c.skill === id).length);
    expect(Math.abs(counts[0]! - counts[1]!)).toBeLessThanOrEqual(2);

    // Let go: no more casts.
    input.release('hotbar.1');
    input.release('hotbar.2');
    const after = client.casts().length;
    play(1000);
    expect(client.casts()).toHaveLength(after);
  });

  it('a press while a key repeats waits out the gap and is not lost', () => {
    input.press('hotbar.1');
    client.emit(castEnded, { caster: ME, skill: 5, cancelled: false });
    clock += 20;
    input.press('hotbar.2');
    // Too soon after skill 5's cast: skill 6 goes out once the gap has passed.
    expect(client.casts().map((c) => c.skill)).toEqual([5]);
    play(CAST_GAP_MS);
    expect(client.casts().map((c) => c.skill)).toContain(6);
  });

  it('a quick tap inside the gap still casts once when the gap ends; a tap during a cooldown does not', () => {
    input.press('hotbar.1');
    input.release('hotbar.1');
    client.emit(castEnded, { caster: ME, skill: 5, cancelled: false });
    clock += 20;
    // Down and up at once, 20 ms after skill 5 went out.
    input.press('hotbar.2');
    input.release('hotbar.2');
    expect(client.casts().map((c) => c.skill)).toEqual([5]);
    play(CAST_GAP_MS);
    expect(client.casts().map((c) => c.skill)).toEqual([5, 6]);
    // Once: it does not repeat.
    play(1000);
    expect(client.casts().map((c) => c.skill)).toEqual([5, 6]);

    // A tap while the skill cools down (more than the gap away) is not kept for later.
    client.emit(cooldownMessage, {
      skill: 5,
      readyMs: 600,
      charges: 0,
      rechargeMs: 0,
      group: '',
      groupMs: 0,
    });
    input.press('hotbar.1');
    input.release('hotbar.1');
    play(1500);
    expect(client.casts().map((c) => c.skill)).toEqual([5, 6]);
  });

  it('a cooldown holds a held key until it ends; a cooldown refusal re-arms it quietly; another refusal stops it with a notice', () => {
    // Cast before: the server says 500 ms are left.
    client.emit(cooldownMessage, {
      skill: 5,
      readyMs: 500,
      charges: 0,
      rechargeMs: 0,
      group: '',
      groupMs: 0,
    });
    input.press('hotbar.1');
    expect(client.casts()).toHaveLength(0);
    play(480);
    expect(client.casts()).toHaveLength(0);
    play(40);
    expect(client.casts()).toHaveLength(1);
    const sentAt = client.casts()[0]!.at;
    expect(sentAt).toBeGreaterThanOrEqual(1500);

    // The server still says not yet (its clock runs a little behind): the key waits that
    // long and tries again, with no notice.
    client.emit(castRefused, {
      skill: 5,
      messageKey: 'skills.error.cooldown',
      params: [],
      ms: 300,
    });
    play(280);
    expect(client.casts()).toHaveLength(1);
    play(40);
    expect(client.casts()).toHaveLength(2);
    expect(notices).toEqual([]);

    // Out of MP: the key stops until pressed again, and the player is told why (the text is
    // the server's string table; here its key).
    client.emit(castRefused, {
      skill: 5,
      messageKey: 'skills.error.resource',
      params: [{ key: 'resource', value: 'MP' }],
      ms: 0,
    });
    play(1000);
    expect(client.casts()).toHaveLength(2);
    expect(notices).toEqual(['skills.error.resource']);
  });

  it('a group cooldown holds every skill of the group', () => {
    client.emit(barMessage, { skills: [skill(5, { group: 'fire' }), skill(6, { group: 'fire' })] });
    client.emit(cooldownMessage, {
      skill: 5,
      readyMs: 0,
      charges: 0,
      rechargeMs: 0,
      group: 'fire',
      groupMs: 800,
    });
    input.press('hotbar.2');
    play(780);
    expect(client.casts()).toHaveLength(0);
    play(40);
    expect(client.casts().map((c) => c.skill)).toEqual([6]);
  });

  it('a dead player casts nothing, and dying stops the keys held', () => {
    input.press('hotbar.1');
    expect(client.casts()).toHaveLength(1);
    client.emit(healthMessage, { hp: 0, maxHp: 100, shield: 0, dead: true });
    expect(useHud.getState().dead).toBe(true);
    play(500);
    expect(client.casts()).toHaveLength(1);
    input.press('hotbar.2');
    expect(client.casts()).toHaveLength(1);
  });

  it('dragging one slot onto another sends one swap, never two writes', () => {
    hud.swap(0, 2);
    hud.swap(1, 1);
    expect(client.sent.map((s) => [s.name, s.payload])).toEqual([
      ['skills.hotbar-swap', { a: 0, b: 2 }],
    ]);
  });
});

describe('class bars and charge stages (B5.11, B5.12)', () => {
  it('a class bar is one more bar with its colour, icon and pips, in HUD order; a bar the job lost goes', () => {
    const icon = 'a'.repeat(64);
    client.emit(resourcesMessage, {
      resources: [
        {
          key: 'glint',
          label: 'bar.glint',
          color: '#7fd6ff',
          slot: 3,
          value: 2,
          max: 5,
          icon,
          pips: true,
        },
        { key: 'mp', label: '', color: '#36d', slot: 1, value: 40, max: 50, icon: '', pips: false },
      ],
    });
    expect(useHud.getState().bars).toEqual([
      { key: 'mp', label: '', color: '#36d', value: 40, max: 50, icon: '', pips: false },
      { key: 'glint', label: 'bar.glint', color: '#7fd6ff', value: 2, max: 5, icon, pips: true },
    ]);
    client.emit(resourcesMessage, {
      resources: [
        { key: 'mp', label: '', color: '#36d', slot: 1, value: 40, max: 50, icon: '', pips: false },
      ],
    });
    expect(useHud.getState().bars.map((b) => b.key)).toEqual(['mp']);
  });

  it('a held charge shows the stage it reached, and lets go of it on the release or when the cast ends', () => {
    client.emit(chargeStageMessage, { skill: 5, stage: 1, stages: 2 });
    expect(useHud.getState().charge).toEqual({ skill: 5, stage: 1, stages: 2 });
    client.emit(chargeStageMessage, { skill: 5, stage: 2, stages: 2 });
    expect(useHud.getState().charge?.stage).toBe(2);
    // Another player's release is not ours.
    client.emit(castReleased, { caster: ME + 1, skill: 5, heldMs: 700, stage: 2, animation: '' });
    expect(useHud.getState().charge).not.toBeNull();
    client.emit(castReleased, { caster: ME, skill: 5, heldMs: 700, stage: 2, animation: '' });
    expect(useHud.getState().charge).toBeNull();
    client.emit(chargeStageMessage, { skill: 5, stage: 1, stages: 2 });
    client.emit(castEnded, { caster: ME, skill: 5, cancelled: true });
    expect(useHud.getState().charge).toBeNull();
  });
});

describe('charges (B5.9)', () => {
  it('the server’s count comes back up on each recharge, up to the most', () => {
    expect(chargesNow(undefined, 3, 0)).toBe(3);
    const c = { left: 0, nextAt: 1000, rechargeMs: 2000 };
    expect(chargesNow(c, 3, 999)).toBe(0);
    expect(nextChargeAt(c, 3, 999)).toBe(1000);
    expect(chargesNow(c, 3, 1000)).toBe(1);
    expect(nextChargeAt(c, 3, 1000)).toBe(3000);
    expect(chargesNow(c, 3, 5000)).toBe(3);
    expect(nextChargeAt(c, 3, 5000)).toBe(Infinity);
  });

  it('a cooldown message keeps the charges of a skill with more than one, on the page clock', () => {
    client.emit(cooldownMessage, {
      skill: 8,
      readyMs: 0,
      charges: 2,
      rechargeMs: 1500,
      group: '',
      groupMs: 0,
    });
    expect(useHud.getState().charges[8]).toEqual({ left: 2, nextAt: 2500, rechargeMs: 2000 });
    // A skill with one charge keeps none.
    client.emit(cooldownMessage, {
      skill: 5,
      readyMs: 400,
      charges: 0,
      rechargeMs: 0,
      group: '',
      groupMs: 0,
    });
    expect(useHud.getState().charges[5]).toBeUndefined();
  });
});

describe('the numbers over a fight (B5.9; owner, combat-hit-tiers-display)', () => {
  const hit = (m: Record<string, number | boolean>) =>
    client.emit(hitMessage, {
      source: ME,
      target: 9,
      amount: 40,
      critical: false,
      missed: false,
      hp: 60,
      maxHp: 100,
      blocked: false,
      reflected: false,
      absorbed: 0,
      hit: true,
      ...m,
    } as never);

  it('each hit shows in its style: dealt, critical, taken, damage over time, a miss and a block as words', () => {
    hit({});
    hit({ critical: true, amount: 90 });
    hit({ target: ME, source: 9, amount: 12 });
    // A critical the player takes has its own style and the same mark as one it deals (B5.1e).
    hit({ target: ME, source: 9, amount: 18, critical: true });
    hit({ hit: false, amount: 5 });
    hit({ missed: true, amount: 0 });
    hit({ blocked: true, amount: 0 });
    // What a shield or mana shield took counts in the number.
    hit({ amount: 30, absorbed: 10 });
    expect(shown).toEqual([
      { target: 9, text: '40', style: 'normal' },
      { target: 9, text: '90!', style: 'critical' },
      { target: ME, text: '12', style: 'taken' },
      { target: ME, text: '18!', style: 'taken_critical' },
      { target: 9, text: '5', style: 'dot' },
      { target: 9, text: 'MISS', style: 'miss' },
      { target: 9, text: 'BLOCK', style: 'block' },
      { target: 9, text: '40', style: 'normal' },
    ]);
  });

  it('heals show with a plus in their own style; on the player too, never as damage taken', () => {
    client.emit(healedMessage, { source: 2, target: ME, amount: 15, hp: 80, maxHp: 100 });
    client.emit(healedMessage, { source: ME, target: 9, amount: 7, hp: 67, maxHp: 100 });
    expect(shown).toEqual([
      { target: ME, text: '+15', style: 'heal' },
      { target: 9, text: '+7', style: 'heal' },
    ]);
  });
});
