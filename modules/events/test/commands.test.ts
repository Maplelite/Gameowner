import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { commonEvents, eventPages, mapEvents, switchDefs, variableDefs } from '../src/index.js';
import { placements } from '@mmorpg/module-npcs';
import type { TestServer } from '../../../tests/support/server.js';
import {
  carried,
  character,
  content,
  eventEntity,
  GEM,
  join,
  reach,
  settle,
  start,
  SWITCH_FESTIVAL,
  SWITCH_QUEST,
  ticksUntil,
  VAR_KILLS,
  type Player,
} from './support.js';

/**
 * B6.9: message, flow, state and script commands. Most lists are common events a test runs
 * for a player (`runCommon`); the speaker and the NPC talk use events on the map.
 */

let ts: TestServer;
const clients: GameClient[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
});

const VAR_B = 2;
const VAR_G = 3;
const FLAG = 3;
const CHEST = 1;
const SPEAKER = 20;
const NPC_EVENT = 21;

/** A command list: `[name, params, indent]`. */
type C = [string, Record<string, unknown>?, number?];
const list = (...cs: C[]) =>
  cs.map(([command, params = {}, indent = 0]) => ({ command, params, indent }));
const setB = (value: number, indent = 0): C => [
  'events.control-variable',
  { id: VAR_B, value },
  indent,
];
const add = (id: number, value: number, indent = 0): C => [
  'events.control-variable',
  { id, op: 'add', value },
  indent,
];

/** `if <test> then B = 1 else B = 2`. */
const branch = (condition: Record<string, unknown>): C[] => [
  ['events.if', { condition }],
  setB(1, 1),
  ['events.else'],
  setB(2, 1),
  ['events.end'],
];

const commons: Record<number, C[]> = {
  // Two pages, then a question with three choices (the third is the cancel branch).
  100: [
    ['events.show-text', { pages: ['Hello {player}.', 'Second page.'] }],
    ['events.choices', { choices: ['Yes', 'No', 'Maybe'], cancel: 2, text: 'Well?' }],
    ['events.when', { index: 0 }],
    ['events.change-gold', { amount: 5 }, 1],
    ['events.when', { index: 1 }],
    ['events.control-variable', { id: VAR_KILLS, value: 100 }, 1],
    ['events.when', { index: 2 }],
    ['events.control-variable', { id: VAR_KILLS, value: 7 }, 1],
    ['events.end'],
    [`events.control-switch`, { id: FLAG }],
  ],
  // The tests of a conditional branch.
  200: branch({ kind: 'switch', id: SWITCH_QUEST }),
  201: branch({ kind: 'variable', id: VAR_KILLS, op: '>=', value: 5 }),
  202: branch({ kind: 'variable', id: VAR_KILLS, op: '=', value_variable: VAR_B }),
  203: branch({ kind: 'self-switch', letter: 'A', event: CHEST }),
  204: branch({ kind: 'gold', op: '>=', value: 10 }),
  205: branch({ kind: 'level', op: '>=', value: 5 }),
  206: branch({ kind: 'item', item: GEM, quantity: 2 }),
  207: branch({ kind: 'condition', when: { condition: 'probe.quest' } }),
  208: branch({ kind: 'switch', id: FLAG, on: false }),
  // A loop that counts to five and breaks.
  210: [
    setB(0),
    ['events.loop'],
    add(VAR_B, 1, 1),
    ['probe.count', {}, 1],
    ['events.if', { condition: { kind: 'variable', id: VAR_B, op: '>=', value: 5 } }, 1],
    ['events.break', {}, 2],
    ['events.end', {}, 1],
    ['events.repeat'],
    ['events.control-switch', { id: FLAG }],
  ],
  // A break leaves the loop it is in, not the one around it.
  211: [
    setB(0),
    ['events.loop'],
    add(VAR_B, 1, 1),
    ['events.loop', {}, 1],
    ['events.break', {}, 2],
    ['events.repeat', {}, 1],
    ['events.if', { condition: { kind: 'variable', id: VAR_B, op: '>=', value: 3 } }, 1],
    ['events.break', {}, 2],
    ['events.end', {}, 1],
    ['events.repeat'],
  ],
  // Labels and jumps.
  212: [
    setB(0),
    ['events.label', { name: 'top' }],
    add(VAR_B, 1),
    ['events.if', { condition: { kind: 'variable', id: VAR_B, op: '<', value: 3 } }],
    ['events.jump', { label: 'top' }, 1],
    ['events.end'],
  ],
  // Exit, and exit inside a called list ends the whole run.
  213: [setB(1), ['events.exit'], setB(9)],
  214: [['events.call-common', { id: 215 }], setB(9)],
  215: [setB(1), ['events.exit']],
  // A common event that calls itself.
  216: [['events.call-common', { id: 216 }]],
  // Calls come back.
  217: [setB(4), ['events.call-common', { id: 218 }], add(VAR_B, 1)],
  218: [add(VAR_B, 10)],
  // Variables.
  220: [
    setB(20),
    add(VAR_B, 5),
    ['events.control-variable', { id: VAR_B, op: 'sub', value: 3 }],
    ['events.control-variable', { id: VAR_B, op: 'mul', value: 2 }],
    ['events.control-variable', { id: VAR_B, op: 'div', value: 5 }],
    ['events.control-variable', { id: VAR_B, op: 'mod', value: 5 }],
    ['events.control-variable', { id: VAR_KILLS, from: 'random', min: 7, max: 7 }],
    ['events.control-variable', { id: VAR_G, from: 'variable', variable: VAR_B }],
  ],
  221: [['events.control-variable', { id: VAR_B, from: 'game', game: 'gold' }]],
  222: [
    ['events.control-variable', { id: VAR_B, from: 'game', game: 'level' }],
    ['events.control-variable', { id: VAR_KILLS, from: 'game', game: 'map' }],
    ['events.control-variable', { id: VAR_G, from: 'game', game: 'x' }],
  ],
  223: [setB(5), ['events.control-variable', { id: VAR_B, op: 'div', value: 0 }]],
  224: [
    ['events.control-switch', { id: SWITCH_FESTIVAL }],
    ['events.control-switch', { id: FLAG, state: 'toggle' }],
    ['events.control-switch', { id: FLAG, state: 'toggle' }],
    ['events.control-switch', { id: FLAG, state: 'toggle' }],
  ],
  225: [['events.change-gold', { amount: 30 }]],
  226: [['events.change-gold', { amount: -100 }]],
  227: [['events.self-switch', { letter: 'B', event: CHEST }]],
  // Input number, a text key with places, a closed box.
  230: [['events.input-number', { variable: VAR_B, digits: 3, text: 'How many?' }], add(VAR_G, 1)],
  231: [['events.show-text', { pages: ['probe.greet', 'Plain: {player}, {v2}, {x}'] }]],
  232: [['events.show-text', { pages: ['One.'] }], setB(77)],
  233: [['inventory.give', { item: GEM }]],
  // Scripts.
  300: [
    [
      'events.script',
      {
        code: "$gameVariables.setValue(2, $gameVariables.value(1) + 5); $gameSwitches.setValue(3, true); $gameVariables.setValue(3, $gameVariables.value(3) + 1); log('hi', 1);",
      },
    ],
  ],
  301: [
    [
      'events.script',
      {
        code: "$gamePlayer.level = 99; $gameVariables.setValue(2, $gamePlayer.level * 100 + $gamePlayer.mapId + ($gamePlayer.name === 'ana' ? 1000 : 0));",
      },
    ],
  ],
  302: [
    [
      'events.script',
      {
        code: "$gameMessage.add('From a script.'); command('events.control-switch', { id: 3, state: 'off' });",
      },
    ],
  ],
  303: [['events.script', { code: 'while (true) {}' }], setB(9)],
  304: [
    ['events.script', { code: 'var a = []; while (true) { a.push(new Array(100000).fill(1)); }' }],
  ],
  305: [
    [
      'events.script',
      {
        code: [
          "var seen = [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof Buffer, typeof globalThis.__host, typeof window].join(',');",
          "var viaCtor = this.constructor.constructor('return typeof process')();",
          "$gameVariables.setValue(2, (seen === 'undefined,undefined,undefined,undefined,undefined,undefined,undefined' && viaCtor === 'undefined') ? 1 : 2);",
          "try { (0, eval)('process.exit(1)'); } catch (e) { $gameVariables.setValue(3, 1); }",
        ].join(' '),
      },
    ],
  ],
  306: [['events.script', { code: '$gameSwitches.value(99);' }]],
  307: [['events.script', { code: 'try { while (true) {} } catch (e) { }' }]],
  308: [
    [
      'events.script',
      { code: "for (var i = 0; i < 500; i++) command('events.comment', { text: 'x' });" },
    ],
  ],
  309: [['events.script', { code: 'throw new Error("no way");' }]],
  // An endless loop that sets a variable each time round.
  310: [
    ['events.script', { code: 'var i = 0; while (true) { $gameVariables.setValue(2, i++); }' }],
  ],
  // Six scripts of about 100 ms each, one after another with no wait.
  311: Array.from({ length: 6 }, (): C => [
    'events.script',
    {
      code: 'var t = Date.now(); while (Date.now() - t < 100) {} $gameVariables.setValue(2, $gameVariables.value(2) + 1);',
    },
  ]),
};

function rows() {
  const out = [...content()];
  out.push(
    [switchDefs, { id: FLAG, name: 'flag', scope: 'player' }],
    [variableDefs, { id: VAR_B, name: 'b', scope: 'player', initial: 0 }],
    [variableDefs, { id: VAR_G, name: 'g', scope: 'global', initial: 0 }],
  );
  for (const [id, cs] of Object.entries(commons)) {
    out.push([commonEvents, { id: Number(id), commands: list(...cs) }]);
  }
  // An event that talks, and an NPC that names one: the speaker is the event or the NPC.
  out.push(
    [mapEvents, { id: SPEAKER, name: 'events.name.sign', map: 1, x: 1200, y: 300 }],
    [
      eventPages,
      {
        id: 201,
        event: SPEAKER,
        look: 'sheet:slime',
        commands: list(['events.show-text', { pages: ['I am a sign.'] }]),
      },
    ],
    [mapEvents, { id: NPC_EVENT, map: 1, x: 1250, y: 300 }],
    [
      eventPages,
      {
        id: 211,
        event: NPC_EVENT,
        trigger: 'none',
        commands: list(
          ['events.show-text', { pages: ['Welcome, traveller.', 'Take care out there.'] }],
          [
            'events.choices',
            { choices: ['Take the gem', 'No thanks'], cancel: 1, text: 'A gift?' },
          ],
          ['events.when', { index: 0 }],
          ['inventory.give', { item: GEM }, 1],
          ['events.show-text', { pages: ['Here you go.'] }, 1],
          ['events.when', { index: 1 }],
          ['events.show-text', { pages: ['Another time.'] }, 1],
          ['events.end'],
        ),
      },
    ],
    [placements, { id: 4, npc: 1, map: 1, x: 460, y: 440, event: NPC_EVENT }],
  );
  return out;
}

const space = () => reach.world.field(1).id;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function boot(): Promise<void> {
  ts = await start(rows() as never);
  const result = await ts.server.content.publish({ author: 'test' });
  expect(result.issues.filter((i) => i.severity === 'error')).toEqual([]);
}

async function player(email: string): Promise<Player> {
  const p = await join(ts, await character(ts, email), clients);
  await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events on the map');
  return p;
}

/** Runs a common event for a player until it ends. */
async function play(p: Player, id: number) {
  const run = reach.events.runCommon(p.characterId, id);
  expect(run, `common event ${id} started`).toBeDefined();
  await ticksUntil(ts, () => run!.ended !== null, `common ${id} ended`);
  return run!;
}

/** Starts a common event that asks something; it waits for the player. */
async function begin(p: Player, id: number) {
  const run = reach.events.runCommon(p.characterId, id)!;
  expect(run).toBeDefined();
  return run;
}

/** The next thing a run showed this player, after `n` it had shown. */
async function shown(p: Player, n: number) {
  await ticksUntil(ts, () => p.heard.dialogs.length > n, `dialog ${n + 1}`);
  return p.heard.dialogs[n]!;
}

/** The reasons scripts were cut off for, as logged. */
const cutOff = () =>
  ts.logs.filter((l) => l.msg === 'a script was cut off').map((l) => l.data?.reason);

const variable = (p: Player, id: number) => reach.events.variable(id, p.characterId);
const gold = (p: Player) => reach.characters.gold.balance(p.characterId);

describe('messages and choices (B6.9 done-when)', () => {
  it('shows text page by page, offers choices that branch, and takes the cancel branch', async () => {
    await boot();
    const p = await player('ana@example.com');
    const run = await begin(p, 100);
    const text = await shown(p, 0);
    expect(text).toMatchObject({
      run: run.id,
      kind: 0,
      pages: ['Hello {player}.', 'Second page.'],
      entity: 0,
    });
    // The server filled the place for the client: the player's own name.
    expect(text.values).toEqual([{ name: 'player', value: 'ana' }]);
    // Nothing else runs until the pages are read.
    await settle(ts, 3);
    expect(p.heard.dialogs).toHaveLength(1);
    p.answer(run.id, 0);
    const question = await shown(p, 1);
    expect(question).toMatchObject({
      kind: 1,
      pages: ['Well?'],
      choices: ['Yes', 'No', 'Maybe'],
      cancel: 2,
    });
    // An answer that is no choice is ignored; the run keeps waiting.
    p.answer(run.id, 9);
    await settle(ts, 3);
    expect(run.ended).toBeNull();
    p.answer(run.id, 0);
    await ticksUntil(ts, () => run.ended !== null, 'ended');
    expect(run.ended).toBe('done');
    expect(await gold(p)).toBe(5);
    expect(variable(p, VAR_KILLS)).toBe(2);
    expect(reach.events.switchOn(FLAG, p.characterId)).toBe(true);
    // The box closes with the run.
    await ticksUntil(ts, () => p.heard.closes.includes(run.id), 'box closed');

    // The second choice has its own branch.
    const second = await begin(p, 100);
    await shown(p, 2);
    p.answer(second.id, 0);
    await shown(p, 3);
    p.answer(second.id, 1);
    await ticksUntil(ts, () => second.ended !== null, 'second ended');
    expect(variable(p, VAR_KILLS)).toBe(100);
    expect(await gold(p)).toBe(5);

    // Closing the box on a question with a cancel choice takes that choice's branch.
    const third = await begin(p, 100);
    await shown(p, 4);
    p.answer(third.id, 0);
    await shown(p, 5);
    p.answer(third.id, -1);
    await ticksUntil(ts, () => third.ended !== null, 'third ended');
    expect(variable(p, VAR_KILLS)).toBe(7);
  });

  it('closing the box on text ends the talk; nobody answers for another player', async () => {
    await boot();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    const run = await begin(a, 232);
    await shown(a, 0);
    b.answer(run.id, 0);
    await settle(ts, 3);
    expect(run.ended).toBeNull();
    a.answer(run.id, -1);
    await ticksUntil(ts, () => run.ended !== null, 'ended');
    expect(variable(a, VAR_B)).toBe(0);
    // Read to the end instead: what follows runs.
    const again = await begin(a, 232);
    await shown(a, 1);
    a.answer(again.id, 0);
    await ticksUntil(ts, () => again.ended !== null, 'ended again');
    expect(variable(a, VAR_B)).toBe(77);
  });

  it('fills the places of a text key: the name, gold, level and a variable', async () => {
    await boot();
    const p = await player('ana@example.com');
    await reach.characters.gold.change(p.characterId, 12, 'test');
    const run = await begin(p, 231);
    const first = await shown(p, 0);
    // The text key is sent as it is (the client translates it); its places are filled.
    expect(first.pages).toEqual(['probe.greet', 'Plain: {player}, {v2}, {x}']);
    expect(first.values.sort((x, y) => x.name.localeCompare(y.name))).toEqual([
      { name: 'gold', value: '12' },
      { name: 'player', value: 'ana' },
      { name: 'v1', value: '2' },
      { name: 'v2', value: '0' },
    ]);
    p.answer(run.id, 0);
    await ticksUntil(ts, () => run.ended !== null, 'ended');
  });

  it('asks for a number and keeps it in a variable, within its digits', async () => {
    await boot();
    const p = await player('ana@example.com');
    const run = await begin(p, 230);
    const ask = await shown(p, 0);
    expect(ask).toMatchObject({ kind: 2, digits: 3, initial: 0, pages: ['How many?'] });
    p.answer(run.id, 1000);
    p.answer(run.id, -5);
    await settle(ts, 3);
    expect(run.ended).toBeNull();
    p.answer(run.id, 42);
    await ticksUntil(ts, () => run.ended !== null, 'ended');
    expect(variable(p, VAR_B)).toBe(42);
    expect(reach.events.variable(VAR_G)).toBe(1);
  });

  it('shows the speaker: an event itself, or the NPC that names the event, with its choices', async () => {
    await boot();
    const p = await player('ana@example.com');
    await ticksUntil(ts, () => reach.npcs.npcsIn(space()).length === 4, 'NPCs there');
    // A map event speaks as itself.
    reach.movement.teleport(p.entity, 1200, 330);
    await settle(ts, 1);
    const sign = eventEntity(p, SPEAKER);
    p.act(sign);
    const said = await shown(p, 0);
    expect(said).toMatchObject({ entity: sign, pages: ['I am a sign.'] });
    p.answer(said.run, 0);
    await ticksUntil(ts, () => p.heard.closes.includes(said.run), 'closed');

    // An NPC speaks as itself: two pages and a choice, one branch gives the gem.
    const npc = reach.npcs.npcsIn(space()).find((e) => reach.npcs.npcOf(e)!.placement.id === 4)!;
    reach.movement.teleport(p.entity, 460, 470);
    await settle(ts, 1);
    p.talk(npc);
    const hello = await shown(p, 1);
    expect(hello).toMatchObject({
      entity: npc,
      kind: 0,
      pages: ['Welcome, traveller.', 'Take care out there.'],
    });
    // The greeting did not show.
    expect(p.heard.dialogues).toEqual([]);
    p.answer(hello.run, 0);
    const gift = await shown(p, 2);
    expect(gift).toMatchObject({ entity: npc, kind: 1, choices: ['Take the gem', 'No thanks'] });
    p.answer(hello.run, 0);
    await ticksUntil(ts, () => carried(p.characterId, GEM) === 1, 'the gem given');
    const thanks = await shown(p, 3);
    expect(thanks.pages).toEqual(['Here you go.']);
    p.answer(hello.run, 0);
    await ticksUntil(ts, () => p.heard.closes.includes(hello.run), 'closed');

    // The other branch gives nothing.
    await pause(300);
    p.talk(npc);
    await shown(p, 4);
    p.answer(p.heard.dialogs[4]!.run, 0);
    await shown(p, 5);
    p.answer(p.heard.dialogs[5]!.run, 1);
    const later = await shown(p, 6);
    expect(later.pages).toEqual(['Another time.']);
    expect(carried(p.characterId, GEM)).toBe(1);
  });

  it('a player who leaves while a box is open: the run ends and nothing after it runs', async () => {
    await boot();
    const who = await character(ts, 'ana@example.com');
    const p = await join(ts, who, clients);
    await ticksUntil(ts, () => reach.events.eventsIn(space()).length > 0, 'events');
    const run = await begin(p, 232);
    await shown(p, 0);
    p.client.close();
    await ticksUntil(ts, () => run.ended !== null, 'ended');
    expect(run.ended).toBe('left');
    expect(variable(p, VAR_B)).toBe(0);
  });

  it('a run nobody answers ends and closes the box', async () => {
    await boot();
    const p = await player('ana@example.com');
    clockFreeze();
    const run = await begin(p, 232);
    await shown(p, 0);
    clockNow(120_001);
    await ticksUntil(ts, () => run.ended !== null, 'timed out');
    expect(run.ended).toBe('timeout');
    await ticksUntil(ts, () => p.heard.closes.includes(run.id), 'closed');
    expect(variable(p, VAR_B)).toBe(0);
  });
});

import { clock } from './support.js';
const clockFreeze = () => clock.freeze();
const clockNow = (plus: number) => {
  clock.now += plus;
};

describe('flow (B6.9)', () => {
  it('branches on switches, variables, self switches, gold, level, items and registered conditions', async () => {
    await boot();
    const p = await player('ana@example.com');
    const result = async (id: number) => {
      await play(p, id);
      return variable(p, VAR_B);
    };
    // Each case runs with the test false, then true; the branch sets B to 1 or 2.
    expect(await result(200)).toBe(2);
    await reach.events.setSwitch(SWITCH_QUEST, true, p.characterId);
    expect(await result(200)).toBe(1);

    expect(await result(201)).toBe(2);
    await reach.events.setVariable(VAR_KILLS, 5, p.characterId);
    expect(await result(201)).toBe(1);

    // Variable against variable: B is 1 or 2 here, kills 5.
    expect(await result(202)).toBe(2);
    // Kills 2 and B 2 are equal now.
    await reach.events.setVariable(VAR_KILLS, 2, p.characterId);
    expect(await result(202)).toBe(1);
    await reach.events.setVariable(VAR_KILLS, 9, p.characterId);
    expect(await result(202)).toBe(2);

    expect(await result(203)).toBe(2);
    await reach.events.setSelfSwitch(CHEST, 'A', true, p.characterId);
    expect(await result(203)).toBe(1);

    expect(await result(204)).toBe(2);
    await reach.characters.gold.change(p.characterId, 10, 'test');
    expect(await result(204)).toBe(1);

    expect(await result(205)).toBe(2);
    await reach.characters.progress.setLevel(p.characterId, 5);
    expect(await result(205)).toBe(1);

    expect(await result(206)).toBe(2);
    await play(p, 233);
    expect(await result(206)).toBe(2);
    await play(p, 233);
    expect(await result(206)).toBe(1);

    expect(await result(207)).toBe(2);
    reach.quest.add(p.characterId);
    expect(await result(207)).toBe(1);

    // A switch tested for off.
    expect(await result(208)).toBe(1);
    await reach.events.setSwitch(FLAG, true, p.characterId);
    expect(await result(208)).toBe(2);
  });

  it('loops and breaks out of the loop it is in', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 210);
    expect(variable(p, VAR_B)).toBe(5);
    expect(reach.counted).toBe(5);
    // The commands after the loop ran.
    expect(reach.events.switchOn(FLAG, p.characterId)).toBe(true);
    // The inner break leaves the inner loop only.
    await play(p, 211);
    expect(variable(p, VAR_B)).toBe(3);
  });

  it('a loop is held to the tick budget: it goes on over ticks, and without a wait it is stopped', async () => {
    const rowsWith = rows();
    rowsWith.push([
      commonEvents,
      {
        id: 400,
        commands: list(['events.loop'], ['probe.count', {}, 1], ['events.repeat']),
      },
    ]);
    rowsWith.push([
      commonEvents,
      {
        id: 401,
        commands: list(
          ['events.loop'],
          ['probe.count', {}, 1],
          ['events.wait', { ms: 100 }, 1],
          ['events.repeat'],
        ),
      },
    ]);
    ts = await start(rowsWith as never);
    await ts.server.content.publish({ author: 'test' });
    await ts.server.settings.set('events', { budget: 10, runawayTicks: 3 });
    const p = await player('ana@example.com');
    const run = reach.events.runCommon(p.characterId, 400)!;
    await ticksUntil(ts, () => run.ended !== null, 'stopped');
    expect(run.ended).toBe('runaway');
    // Three ticks of ten commands, a count and a repeat each.
    expect(reach.counted).toBe(15);
    // With a wait in it the loop is fine: it counts as time passes, and the player ends it.
    reach.counted = 0;
    const waiting = reach.events.runCommon(p.characterId, 401)!;
    await ticksUntil(ts, () => reach.counted >= 3, 'counting');
    expect(waiting.ended).toBeNull();
    reach.events.interpreter.end(waiting, 'gone');
  });

  it('jumps to labels, exits the whole event, calls common events and stops calls that nest too deep', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 212);
    expect(variable(p, VAR_B)).toBe(3);
    await play(p, 213);
    expect(variable(p, VAR_B)).toBe(1);
    // An exit inside a called list ends the run, not just the call.
    await reach.events.setVariable(VAR_B, 0, p.characterId);
    await play(p, 214);
    expect(variable(p, VAR_B)).toBe(1);
    // A call comes back.
    await play(p, 217);
    expect(variable(p, VAR_B)).toBe(15);
    // A common event calling itself fails at the depth cap and tells the player why.
    const run = await play(p, 216);
    expect(run.ended).toBe('failed');
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]).toMatchObject({ text: 'calls nest deeper than 32' });
  });

  it('the depth cap is a setting', async () => {
    await boot();
    await ts.server.settings.set('events', { callDepth: 4 });
    const p = await player('ana@example.com');
    const run = await play(p, 216);
    expect(run.ended).toBe('failed');
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.text).toBe('calls nest deeper than 4');
  });
});

describe('state (B6.9)', () => {
  it('sets variables by every operation and source', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 220);
    // (20 + 5 - 3) * 2 = 44; 44 / 5 = 8 (whole); 8 % 5 = 3.
    expect(variable(p, VAR_B)).toBe(3);
    expect(variable(p, VAR_KILLS)).toBe(7);
    // A whole-server variable read from a player's.
    expect(reach.events.variable(VAR_G)).toBe(3);
    await reach.characters.gold.change(p.characterId, 40, 'test');
    await play(p, 221);
    expect(variable(p, VAR_B)).toBe(40);
    await play(p, 222);
    expect(variable(p, VAR_B)).toBe(1);
    expect(variable(p, VAR_KILLS)).toBe(1);
    expect(reach.events.variable(VAR_G)).toBe(Math.floor(reach.world.position(p.entity)!.x));
  });

  it('refuses a division by zero and tells the player', async () => {
    await boot();
    const p = await player('ana@example.com');
    const run = await play(p, 223);
    expect(run.ended).toBe('failed');
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.text).toBe('a variable cannot be divided by zero');
    expect(variable(p, VAR_B)).toBe(5);
  });

  it('turns switches on, off and over, in the scope each one has', async () => {
    await boot();
    const a = await player('ana@example.com');
    const b = await player('bowen@example.com');
    await play(a, 224);
    // The whole server's festival is on for everyone; the flag was flipped three times: on.
    expect(reach.events.switchOn(SWITCH_FESTIVAL)).toBe(true);
    expect(reach.events.switchOn(FLAG, a.characterId)).toBe(true);
    expect(reach.events.switchOn(FLAG, b.characterId)).toBe(false);
  });

  it('turns the self switch of another event on', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 227);
    expect(reach.events.selfSwitchOn(CHEST, 'B', p.characterId)).toBe(true);
    expect(reach.events.selfSwitchOn(CHEST, 'A', p.characterId)).toBe(false);
  });

  it('gives and takes gold; taking more than there is fails the run and takes nothing', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 225);
    expect(await gold(p)).toBe(30);
    const run = await play(p, 226);
    expect(run.ended).toBe('failed');
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.text).toBe('You do not have enough gold.');
    expect(await gold(p)).toBe(30);
  });
});

describe('the script command (B6.9, Review D25)', () => {
  it('reads and sets switches and variables with MZ names, and logs', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 300);
    expect(variable(p, VAR_B)).toBe(7);
    expect(reach.events.switchOn(FLAG, p.characterId)).toBe(true);
    expect(reach.events.variable(VAR_G)).toBe(1);
    expect(ts.logs.some((l) => l.msg === 'script' && l.data?.line === 'hi 1')).toBe(true);
  });

  it('reads the player, read only', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 301);
    // Level 1 on map 1 is 101; the name adds 1000. Setting level did nothing.
    expect(variable(p, VAR_B)).toBe(1101);
  });

  it('queues messages and commands that run after it, in order', async () => {
    await boot();
    const p = await player('ana@example.com');
    await reach.events.setSwitch(FLAG, true, p.characterId);
    const run = await begin(p, 302);
    const said = await shown(p, 0);
    expect(said.pages).toEqual(['From a script.']);
    expect(reach.events.switchOn(FLAG, p.characterId)).toBe(true);
    p.answer(run.id, 0);
    await ticksUntil(ts, () => run.ended !== null, 'ended');
    expect(reach.events.switchOn(FLAG, p.characterId)).toBe(false);
  });

  it('cuts off an endless loop, logs it and fails the run; later events still run', async () => {
    await boot();
    await ts.server.settings.set('events', { scriptMs: 50 });
    const p = await player('ana@example.com');
    const before = performance.now();
    const run = await play(p, 303);
    expect(performance.now() - before).toBeLessThan(2000);
    expect(run.ended).toBe('failed');
    expect(cutOff()).toEqual(['time']);
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.text).toBe('The script took too long.');
    // The command after it did not run.
    expect(variable(p, VAR_B)).toBe(0);
    // A script cannot catch the cut-off and go on.
    const caught = await play(p, 307);
    expect(caught.ended).toBe('failed');
  });

  it('a loop that sets a value until it is cut off saves the value once, with the last one set', async () => {
    await boot();
    await ts.server.settings.set('events', { scriptMs: 50 });
    const p = await player('ana@example.com');
    const run = await play(p, 310);
    expect(run.ended).toBe('failed');
    expect(cutOff()).toEqual(['time']);
    // It got far, and the table holds what memory holds.
    const last = variable(p, VAR_B);
    expect(last).toBeGreaterThan(100);
    const [row] = await ts.server.db.query<{ value: number }>(
      "SELECT value FROM events_state_player WHERE character_id = $1 AND kind = 'v' AND id = $2",
      [p.characterId, VAR_B],
    );
    expect(Number(row!.value)).toBe(last);
  });

  it('counts scripts’ time against the run’s tick: a run of slow scripts goes on over ticks', async () => {
    await boot();
    // Room for each script (a slow machine may stretch one), and three of them in a tick.
    await ts.server.settings.set('events', { scriptMs: 300 });
    const p = await player('ana@example.com');
    const run = reach.events.runCommon(p.characterId, 311)!;
    // One tick: the scripts may take `scriptMs` in all, so three of 100 ms at most.
    ts.server.runTick();
    await vi.waitFor(() => expect(run.busy).toBe(false), { timeout: 5000 });
    expect(variable(p, VAR_B)).toBeGreaterThanOrEqual(1);
    expect(variable(p, VAR_B)).toBeLessThanOrEqual(3);
    expect(run.ended).toBeNull();
    // The rest run on the next ticks, and the run ends well.
    await ticksUntil(ts, () => run.ended !== null, 'the slow scripts');
    expect(run.ended).toBe('done');
    expect(variable(p, VAR_B)).toBe(6);
  });

  it('cuts off a memory bomb', async () => {
    await boot();
    await ts.server.settings.set('events', { scriptMemoryMb: 2, scriptMs: 2000 });
    const p = await player('ana@example.com');
    const run = await play(p, 304);
    expect(run.ended).toBe('failed');
    expect(cutOff()).toEqual(['memory']);
    await ticksUntil(ts, () => p.heard.refused.length === 1, 'refused');
    expect(p.heard.refused[0]!.text).toBe('The script used too much memory.');
  });

  it('cannot reach the host: no process, require, fetch, timers or constructor tricks', async () => {
    await boot();
    const p = await player('ana@example.com');
    await play(p, 305);
    // B is 1 when none of the host's names exist in the script's world.
    expect(variable(p, VAR_B)).toBe(1);
    // Reaching for `process` is an error the script can see, and no more.
    expect(reach.events.variable(VAR_G)).toBe(1);
  });

  it('fails the run for an error it throws, a name that does not exist or too many commands', async () => {
    await boot();
    const p = await player('ana@example.com');
    for (const [id, text] of [
      [306, 'The script failed: switch 99 does not exist'],
      [308, 'The script failed: a script may queue 100 commands at most'],
      [309, 'The script failed: no way'],
    ] as const) {
      const before = p.heard.refused.length;
      const run = await play(p, id);
      expect(run.ended).toBe('failed');
      await ticksUntil(ts, () => p.heard.refused.length > before, 'refused');
      expect(p.heard.refused.at(-1)!.text).toBe(text);
    }
  });
});

describe('publish checks of the new commands (B6.9)', () => {
  it('names bad shapes, missing labels, missing references and bad parameters', async () => {
    const bad = rows();
    const lists: Record<number, C[]> = {
      500: [['events.if', { condition: { kind: 'switch', id: 1 } }], setB(1, 1)],
      501: [['events.jump', { label: 'nowhere' }]],
      502: [['events.break']],
      503: [['events.if', { condition: { kind: 'switch', id: 1 } }], setB(1), ['events.end']],
      504: [
        ['events.choices', { choices: ['A', 'B', 'C'] }],
        ['events.when', { index: 0 }],
        ['events.when', { index: 1 }],
        ['events.end'],
      ],
      505: [['events.if', { condition: { kind: 'switch', id: 99 } }], ['events.end']],
      506: [['events.call-common', { id: 999 }]],
      507: [['events.choices', { choices: ['Only one'] }]],
      508: [['events.script', { code: '  ' }]],
      509: [['events.control-variable', { id: 77, from: 'variable' }]],
      510: [
        ['events.label', { name: 'a' }],
        ['events.label', { name: 'a' }],
      ],
      511: [['events.else']],
      512: [['events.control-switch', { id: 77 }]],
      513: [['events.if', { condition: { kind: 'item' } }], ['events.end']],
    };
    for (const [id, cs] of Object.entries(lists)) {
      bad.push([commonEvents, { id: Number(id), commands: list(...cs) }]);
    }
    ts = await start(bad as never);
    const result = await ts.server.content.publish({ author: 'test' });
    const errors = result.issues.filter((i) => i.severity === 'error');
    const about = (id: number) => errors.filter((i) => i.key === String(id)).map((i) => i.message);
    expect(about(500).join('|')).toMatch(/never closed with events\.end/);
    expect(about(501).join('|')).toMatch(/no label nowhere/);
    expect(about(502).join('|')).toMatch(/not inside a loop/);
    expect(about(503).join('|')).toMatch(/indent should be 1, it is 0/);
    expect(about(504).join('|')).toMatch(/3 choices and 2 branches/);
    expect(about(505).join('|')).toMatch(/switch 99 does not exist/);
    expect(about(506).join('|')).toMatch(/common event 999 does not exist/);
    expect(about(507).join('|')).toMatch(/events\.choices/);
    expect(about(508).join('|')).toMatch(/script is empty/);
    expect(about(509).join('|')).toMatch(/variable 77 does not exist/);
    expect(about(509).join('|')).toMatch(/name the variable to read/);
    expect(about(510).join('|')).toMatch(/label a is there twice/);
    expect(about(511).join('|')).toMatch(/no branch for this else/);
    expect(about(512).join('|')).toMatch(/switch 77 does not exist/);
    expect(about(513).join('|')).toMatch(/name the item/);
    // The valid lists above raised nothing.
    for (const id of Object.keys(commons)) expect(about(Number(id))).toEqual([]);
  });
});
