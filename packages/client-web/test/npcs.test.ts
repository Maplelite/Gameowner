import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDef } from '@mmorpg/sdk';
import type { P2DCamera, PaperdollLibrary, SheetDef } from '@mmorpg/render-core';
import {
  closedMessage,
  closeMessage,
  dialogueMessage,
  MARKERS,
  NpcClient,
  npcInfo,
  npcSay,
  refusedMessage,
  roleMessage,
  type NpcInfo,
  type NpcNet,
} from '@mmorpg/module-npcs/client';

// The game's modules read the page's address as they load.
vi.hoisted(() => {
  const g = globalThis as { location?: unknown };
  g.location ??= { search: '', protocol: 'http:', host: 'localhost' };
});

import { loadStrings } from '../src/game/api.js';
import { dialogue, pagesOf, useDialogue } from '../src/game/dialogue.js';
import { NPC_TAG_COLOR, Npcs, useNpcs } from '../src/game/npcs.js';
import { setSavedLooks } from '../src/game/saved-looks.js';

/**
 * The dialogue box's API (B6.6; the base the event blocks extend) and the NPCs on screen:
 * which entity draws how, the name tags in the NPCs' colour with their markers, the nearest
 * one for the context key, and a talk from greeting to role button.
 */

describe('the dialogue box (B6.6)', () => {
  afterEach(() => dialogue.close('game'));

  it('splits a text into pages at blank lines', () => {
    expect(pagesOf('Hello.\n\nSecond page.\n  \nThird.')).toEqual([
      'Hello.',
      'Second page.',
      'Third.',
    ]);
    expect(pagesOf('One line\nand another')).toEqual(['One line\nand another']);
    expect(pagesOf('')).toEqual(['']);
  });

  it('turns pages, offers choices on theirs, and tells its opener what the player did, once', () => {
    const choose = vi.fn();
    const closed = vi.fn();
    const id = dialogue.show(
      { entity: 5, name: 'Mira', look: '' },
      [
        { text: 'one', choices: [] },
        { text: 'two', choices: [{ id: 'a', label: 'A' }] },
      ],
      { choose, closed },
    );
    expect(useDialogue.getState().view).toMatchObject({ id, page: 0 });
    // A choice that is not on the page shown does nothing.
    dialogue.choose('a');
    expect(choose).not.toHaveBeenCalled();
    dialogue.next();
    expect(dialogue.current()?.page).toBe(1);
    // Next does nothing on a page with choices: one must be picked.
    dialogue.next();
    expect(dialogue.current()?.page).toBe(1);
    dialogue.choose('a');
    expect(choose).toHaveBeenCalledWith('a', 1);
    dialogue.back();
    expect(dialogue.current()?.page).toBe(0);
    // An event adds a page and moves on to it (B6.8, B6.9).
    dialogue.add(id, [{ text: 'three', choices: [] }]);
    dialogue.goTo(id, 2);
    expect(dialogue.current()?.pages[2]?.text).toBe('three');
    // A late call for an old dialogue changes nothing.
    dialogue.add(id - 1, [{ text: 'stale', choices: [] }]);
    expect(dialogue.current()?.pages).toHaveLength(3);
    // Next on the last page with no handler for it closes, as the player's.
    dialogue.next();
    expect(dialogue.current()).toBeNull();
    expect(closed).toHaveBeenCalledWith('player');
    dialogue.close('player');
    expect(closed).toHaveBeenCalledOnce();
  });

  it('a new dialogue replaces the one showing, which hears that the game closed it', () => {
    const first = vi.fn();
    const done = vi.fn();
    dialogue.show(null, [{ text: 'a', choices: [] }], { closed: first });
    dialogue.show(null, [{ text: 'b', choices: [] }], { done });
    expect(first).toHaveBeenCalledWith('game');
    // With a `done` handler, the last page's Next is the handler's to act on.
    dialogue.next();
    expect(done).toHaveBeenCalledOnce();
    expect(dialogue.current()?.pages[0]?.text).toBe('b');
  });
});

/** A page element with what the overlays use. */
interface FakeElement {
  id: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  textContent: string;
  children: FakeElement[];
  readonly lastChild: FakeElement | null;
  append(...children: FakeElement[]): void;
  prepend(child: FakeElement): void;
  before(): void;
  remove(): void;
  querySelector(): null;
}

function element(): FakeElement {
  return {
    id: '',
    className: '',
    style: {},
    dataset: {},
    textContent: '',
    children: [],
    get lastChild() {
      return this.children.at(-1) ?? null;
    },
    append(...children) {
      this.children.push(...children);
    },
    prepend(child) {
      this.children.unshift(child);
    },
    before() {},
    remove() {},
    querySelector: () => null,
  };
}

function fakeNet() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const sent: [string, unknown][] = [];
  const net: NpcNet = {
    on: <T>(def: MessageDef<T>, handler: (payload: T) => void) => {
      handlers.set(def.name, handler as (payload: unknown) => void);
      return () => handlers.delete(def.name);
    },
    send: (def, payload) => void sent.push([def.name, payload]),
    flush: () => {},
  };
  const hear = <T>(def: MessageDef<T>, payload: T) => handlers.get(def.name)!(payload);
  return { net, hear, sent };
}

const info = (entity: number, extra: Partial<NpcInfo> = {}): NpcInfo => ({
  entity,
  npc: 1,
  name: 'npcs.ui.stranger',
  look: 'sheet:slime',
  radius: 12,
  range: 96,
  marker: MARKERS.indexOf('talk'),
  shown: true,
  hp: 0,
  maxHp: 0,
  idle: 'stand',
  talk: true,
  ...extra,
});

describe('NPCs on screen (B6.6)', () => {
  const drawn = new Map<number, { x: number; y: number; z: number }>();
  const notices: string[] = [];
  /** Entities that lie dead. */
  const fallen = new Set<number>();
  let sheets: Map<string, SheetDef> | undefined;
  let npcs: Npcs;
  const slime = { frame: 64, foot: 17 } as unknown as SheetDef;
  const library = {
    part: (id: string) => (id.includes('missing') ? undefined : { id }),
    palette: () => undefined,
  } as unknown as PaperdollLibrary;

  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: element,
      getElementById: () => null,
      body: element(),
    });
    const camera = new THREE.OrthographicCamera(-480, 480, 300, -300, 0.1, 5000);
    camera.position.set(0, 0, 1000);
    camera.updateMatrixWorld();
    drawn.clear();
    notices.length = 0;
    fallen.clear();
    sheets = undefined;
    npcs = new Npcs({
      view: { camera } as unknown as P2DCamera,
      sheets: () => sheets,
      where: (e) => drawn.get(e),
      dead: (e) => fallen.has(e),
      notice: (text) => void notices.push(text),
    });
  });

  afterEach(() => {
    dialogue.close('game');
    vi.unstubAllGlobals();
  });

  it('draws an NPC by its look, waits for the art, and draws none this player does not see', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10));
    hear(npcInfo, info(11, { look: 'body=lpc.male.body head=lpc.male.missing_head' }));
    hear(npcInfo, info(12, { shown: false }));
    hear(npcInfo, info(13, { look: 'sheet:nobody' }));
    // Not an NPC: null, so the world draws it as a player or a monster.
    expect(npcs.body(99, library)).toBeNull();
    // The sheets are not in yet: it waits.
    expect(npcs.body(10, library)).toBeUndefined();
    sheets = new Map([['slime', slime]]);
    expect(npcs.body(10, library)).toEqual({ sheet: slime });
    // A paper doll with the parts the art has.
    expect(npcs.body(11, library)).toEqual({ look: { body: { part: 'lpc.male.body' } } });
    expect(npcs.body(12, library)).toBeUndefined();
    // A sheet the art lacks: a stand-in.
    expect(npcs.body(13, library)).toEqual({ standIn: true });
  });

  it('draws an NPC whose look names a saved look exactly as one with the typed code (B4.6b)', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    const code = 'body=lpc.male.body@body.olive head=lpc.male.heads_human_male';
    setSavedLooks({ hero: code });
    hear(npcInfo, info(20, { look: 'look:hero' }));
    hear(npcInfo, info(21, { look: code }));
    hear(npcInfo, info(22, { look: 'look:gone' }));
    expect(npcs.body(20, library)).toEqual(npcs.body(21, library));
    expect(npcs.body(20, library)).toEqual({
      look: {
        body: { part: 'lpc.male.body' },
        head: { part: 'lpc.male.heads_human_male' },
      },
    });
    // A saved look that was removed draws a stand-in, never a crash.
    expect(npcs.body(22, library)).toEqual({ standIn: true });
    setSavedLooks({});
  });

  it('draws a saved look again with what it is now, when the looks are loaded again (B4.6b)', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    // Not published yet when the NPC came into view: a stand-in.
    setSavedLooks({});
    hear(npcInfo, info(30, { look: 'look:captain' }));
    expect(npcs.body(30, library)).toEqual({ standIn: true });
    // Published while the player is signed in: the same text now reads as the look.
    setSavedLooks({ captain: 'body=lpc.male.body@body.olive head=lpc.male.heads_human_male' });
    expect(npcs.body(30, library)).toMatchObject({ look: { body: { part: 'lpc.male.body' } } });
    // Edited: the text is the same, the drawn look is the new one.
    setSavedLooks({ captain: 'body=lpc.male.body head=lpc.male.heads_human_female' });
    const changed = npcs.body(30, library) as { look: { head: { part: string } } };
    expect(changed.look.head.part).toBe('lpc.male.heads_human_female');
    setSavedLooks({});
  });

  it('shows a guard or an escort with an HP bar once it is hurt, and no bar when it lies dead or is whole again', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10, { hp: 300, maxHp: 300 }));
    // An ordinary NPC has no HP and never a bar.
    hear(npcInfo, info(11));
    drawn.set(10, { x: 100, y: 100, z: 0 });
    drawn.set(11, { x: 180, y: 100, z: 0 });
    npcs.update(960, 600, undefined);
    expect(npcs.tags.tag(10)).toMatchObject({ bar: false });
    // A hit says its HP: the bar shows, half full.
    npcs.setHp(10, 150, 300);
    npcs.setHp(11, 1, 2);
    npcs.update(960, 600, undefined);
    expect(npcs.tags.tag(10)).toMatchObject({ bar: true, hp: 0.5 });
    expect(npcs.tags.tag(11)).toMatchObject({ bar: false });
    // Dead: no bar. Standing up again: whole, no bar.
    npcs.setHp(10, 0, 300);
    fallen.add(10);
    npcs.update(960, 600, undefined);
    expect(npcs.tags.tag(10)).toMatchObject({ bar: false });
    fallen.delete(10);
    npcs.revived(10);
    npcs.update(960, 600, undefined);
    expect(npcs.tags.tag(10)).toMatchObject({ bar: false, hp: 1 });
  });

  it('plays the idle animation the placement chose while it stands, and idle when the art lacks it', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10, { idle: 'combat_idle' }));
    hear(npcInfo, info(11));
    hear(npcInfo, info(12, { idle: 'sit' }));
    const has = (name: string) => ['idle', 'stand', 'combat_idle'].includes(name);
    expect(npcs.idleOf(10, has)).toBe('combat_idle');
    expect(npcs.idleOf(11, has)).toBe('stand');
    // One the dolls lack plays as idle; an entity that is no NPC plays nothing of its own.
    expect(npcs.idleOf(12, has)).toBe('idle');
    expect(npcs.idleOf(99, has)).toBeUndefined();
    expect(npcs.idleOf(10, (name) => name === 'idle')).toBe('idle');
  });

  it('shows yellow name tags with markers over the drawn NPCs, and offers the nearest in range', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10, { marker: MARKERS.indexOf('ready') }));
    hear(npcInfo, info(11, { marker: MARKERS.indexOf('none') }));
    hear(npcInfo, info(12, { shown: false }));
    drawn.set(10, { x: 100, y: 100, z: 0 });
    drawn.set(11, { x: 180, y: 100, z: 0 });
    drawn.set(12, { x: 90, y: 100, z: 0 });
    npcs.update(960, 600, { x: 150, y: 100 });
    expect(npcs.tags.tag(10)).toMatchObject({
      text: 'Stranger',
      color: NPC_TAG_COLOR,
      marker: 'ready',
    });
    expect(npcs.tags.tag(11)).toMatchObject({ marker: '' });
    // The hidden one has no tag, and is never offered though it is nearest.
    expect(npcs.tags.tag(12)).toBeUndefined();
    expect(useNpcs.getState().near).toEqual({ entity: 11, name: 'Stranger' });
    npcs.update(960, 600, { x: 90, y: 100 });
    expect(useNpcs.getState().near?.entity).toBe(10);
    npcs.update(960, 600, { x: 900, y: 100 });
    expect(useNpcs.getState().near).toBeNull();
  });

  it('does not offer an animal that does not talk, and a tap on it speaks to nobody (E15)', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10, { talk: false }));
    hear(npcInfo, info(11));
    drawn.set(10, { x: 100, y: 100, z: 0 });
    drawn.set(11, { x: 180, y: 100, z: 0 });
    // The goat is nearest, but the context key offers the keeper.
    npcs.update(960, 600, { x: 110, y: 100 });
    expect(useNpcs.getState().near?.entity).toBe(11);
    expect(npcs.isNpc(10)).toBe(true);
    expect(npcs.canTalk(10)).toBe(false);
    expect(npcs.canTalk(11)).toBe(true);
    expect(npcs.canTalk(99)).toBe(false);
  });

  it('shows the greeting page by page with the role buttons last, and asks for the role chosen', () => {
    const { net, hear, sent } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10));
    npcs.talkTo(10);
    hear(dialogueMessage, {
      entity: 10,
      npc: 1,
      name: 'npcs.ui.stranger',
      look: 'sheet:slime',
      text: 'Welcome.\n\nI keep things.',
      buttons: [{ role: 'storage', label: 'inventory.role.storage' }],
    });
    const view = dialogue.current()!;
    expect(view.speaker).toEqual({ entity: 10, name: 'Stranger', look: 'sheet:slime' });
    expect(view.pages.map((p) => [p.text, p.choices.map((c) => c.id)])).toEqual([
      ['Welcome.', []],
      ['I keep things.', ['role:storage']],
    ]);
    dialogue.next();
    dialogue.choose('role:storage');
    // The role is asked for and the box closes; the server ends the talk, so no close is sent.
    expect(dialogue.current()).toBeNull();
    expect(sent).toEqual([
      ['npcs.talk', { entity: 10 }],
      [roleMessage.name, { entity: 10, role: 'storage' }],
    ]);
  });

  it('a close by the player is sent; one by the server, a refusal, or a new connection is not', () => {
    const { net, hear, sent } = fakeNet();
    npcs.use(new NpcClient(net));
    const talk = () =>
      hear(dialogueMessage, { entity: 10, npc: 1, name: '', look: '', text: 'Hi.', buttons: [] });
    talk();
    dialogue.close('player');
    expect(sent).toEqual([[closeMessage.name, { entity: 10 }]]);
    // The player walked away: the server closes it.
    talk();
    hear(closedMessage, { entity: 10 });
    expect(dialogue.current()).toBeNull();
    // A refusal says why on the HUD.
    hear(refusedMessage, { entity: 10, messageKey: 'npcs.error.too_far' });
    expect(notices).toEqual(['Come closer to talk.']);
    // A rejoin's new connection: the talk on the old one ends quietly.
    talk();
    npcs.use(new NpcClient(fakeNet().net));
    expect(dialogue.current()).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it('names an NPC anew when a publish or a language change loads a new string table', async () => {
    (document as unknown as { documentElement: object }).documentElement = {};
    /** The server's string table, as `loadStrings` reads it. */
    const table = (strings: Record<string, string>, contentVersion: number, locale: string) => {
      vi.stubGlobal('fetch', async () => ({
        ok: true,
        json: async () => ({ strings, contentVersion, locale, locales: ['en', 'fr'] }),
      }));
      return loadStrings(locale);
    };
    try {
      await table({ 'opening.npc.mira': 'Mira' }, 1, 'en');
      const { net, hear } = fakeNet();
      npcs.use(new NpcClient(net));
      hear(npcInfo, info(10, { name: 'opening.npc.mira' }));
      drawn.set(10, { x: 100, y: 100, z: 0 });
      npcs.update(960, 600, { x: 110, y: 100 });
      expect(npcs.tags.tag(10)?.text).toBe('Mira');
      expect(useNpcs.getState().near).toEqual({ entity: 10, name: 'Mira' });
      // The game creator renames her and publishes while the player stands beside her.
      await table({ 'opening.npc.mira': 'Mirabel' }, 2, 'en');
      npcs.update(960, 600, { x: 110, y: 100 });
      expect(npcs.tags.tag(10)?.text).toBe('Mirabel');
      expect(useNpcs.getState().near).toEqual({ entity: 10, name: 'Mirabel' });
      // The player picks French in the settings: the same content, another language.
      await table({ 'opening.npc.mira': 'Mirabelle' }, 2, 'fr');
      npcs.update(960, 600, { x: 110, y: 100 });
      expect(npcs.tags.tag(10)?.text).toBe('Mirabelle');
      expect(useNpcs.getState().near).toEqual({ entity: 10, name: 'Mirabelle' });
    } finally {
      // The table every other test reads: the client's own English.
      await table({}, 0, 'en');
    }
  });

  it('says a line over an NPC in a balloon over its head, which goes when its time is up', () => {
    const { net, hear } = fakeNet();
    npcs.use(new NpcClient(net));
    hear(npcInfo, info(10));
    drawn.set(10, { x: 100, y: 100, z: 0 });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      hear(npcSay, { entity: 10, text: 'npcs.ui.stranger', ms: 2_000 });
      npcs.update(960, 600, undefined);
      expect(npcs.counts.said).toBe(1);
      expect(npcs.balloons.count).toBe(1);
      expect(npcs.balloons.textOf(10)).toBe('Stranger');
      const first = npcs.balloons.placeOf(10)!;
      expect(Number.isFinite(first.x)).toBe(true);
      expect(Number.isFinite(first.y)).toBe(true);
      // It hangs over the head: as the NPC is drawn lower, the balloon goes down with it.
      drawn.set(10, { x: 100, y: 300, z: 0 });
      npcs.update(960, 600, undefined);
      expect(npcs.balloons.placeOf(10)!.y).toBeGreaterThan(first.y);
      // Its time up, it goes.
      now.mockReturnValue(4_000);
      npcs.update(960, 600, undefined);
      expect(npcs.balloons.count).toBe(0);
      expect(npcs.balloons.textOf(10)).toBeUndefined();
      // Another line, and a map change takes them all.
      hear(npcSay, { entity: 10, text: 'npcs.ui.stranger', ms: 2_000 });
      npcs.update(960, 600, undefined);
      expect(npcs.balloons.count).toBe(1);
      npcs.clear();
      expect(npcs.balloons.count).toBe(0);
    } finally {
      now.mockRestore();
    }
  });
});
