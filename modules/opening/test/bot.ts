import { resolve } from 'node:path';
import { expect } from 'vitest';
import { GameClient } from '@mmorpg/client-core';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type EntityId } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { ClassesApi } from '@mmorpg/module-classes';
import type { WorldApi } from '@mmorpg/module-core-world';
import {
  actMessage,
  answerMessage,
  dialogMessage,
  type EventDialog,
  type EventsApi,
} from '@mmorpg/module-events';
import type { FactionsApi } from '@mmorpg/module-factions';
import type { InventoryApi } from '@mmorpg/module-inventory';
import type { MailApi } from '@mmorpg/module-mail';
import type { PetsApi } from '@mmorpg/module-pets';
import type { MovementApi } from '@mmorpg/module-movement';
import type { QuestsApi } from '@mmorpg/module-quests';
import { enteredWorld, enterWorld } from '@mmorpg/module-sessions';
import { BASE_JOBS, MAPS, OPENING_STRINGS, TIDEWICK_SPAWN } from '../src/index.js';
import { LINE } from '../src/line/ids.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { signUp } from '../../../tests/support/accounts.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';
import { until } from '../../../tests/support/wait.js';

/**
 * A bot for the faction line (G7): a real server with the opening seeded, players that join
 * through a real client, and a loop that answers their dialogue boxes as a player would.
 */

const root = resolve(import.meta.dirname, '../../..');
let ts: TestServer | undefined;
const clients: GameClient[] = [];
export let apis: {
  chars: CharactersApi;
  classes: ClassesApi;
  events: EventsApi;
  factions: FactionsApi;
  inventory: InventoryApi;
  mail: MailApi;
  movement: MovementApi;
  pets: PetsApi;
  quests: QuestsApi;
  world: WorldApi;
};

export const probe = defineModule({
  manifest: {
    id: 'line-probe',
    version: '1.0.0',
    layer: 'social',
    requires: {
      'core-world': '^0.1.0',
      characters: '^0.1.0',
      classes: '^0.1.0',
      events: '^0.1.0',
      factions: '^0.1.0',
      inventory: '^0.1.0',
      mail: '^0.1.0',
      movement: '^0.1.0',
      pets: '^0.1.0',
      quests: '^0.1.0',
    },
  },
  start(c) {
    apis = {
      chars: c.modules.api<CharactersApi>('characters')!,
      classes: c.modules.api<ClassesApi>('classes')!,
      events: c.modules.api<EventsApi>('events')!,
      factions: c.modules.api<FactionsApi>('factions')!,
      inventory: c.modules.api<InventoryApi>('inventory')!,
      mail: c.modules.api<MailApi>('mail')!,
      movement: c.modules.api<MovementApi>('movement')!,
      pets: c.modules.api<PetsApi>('pets')!,
      quests: c.modules.api<QuestsApi>('quests')!,
      world: c.modules.api<WorldApi>('core-world')!,
    };
  },
});

/** Closes the bots’ clients and stops the server (run after each test). */
export async function stopAll(): Promise<void> {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
  ts = undefined;
}

export async function boot(): Promise<TestServer> {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await readModulesFile(resolve(root, 'modules.json'));
  ts = testServer([...(await loadEnabledModules(sources, enabled)), probe], { autoTick: true });
  await ts.server.start();
  await ts.server.settings.set('opening', { seed: true });
  expect(await ts.server.seedIfEmpty()).toBeGreaterThan(0);
  return ts;
}

export interface Bot {
  /** How many dialogue boxes the bot has answered (the rest are new). */
  seen: number;
  /** When the last answer went out (answers are rate limited). */
  lastAnswer: number;
  id: number;
  entity: EntityId;
  dialogs: EventDialog[];
  /** What the bot said to each question, in order. */
  answers: string[];
}

let names = 0;

export const LOOK = {
  body: 'male',
  head: 'human',
  skin: 'skin-light',
  hair: 'hair-plain',
  hair_colour: 'hair-chestnut',
  shirt: 'shirt-blue',
  legs: 'pants',
  feet: 'shoes',
};

/** A player in the world through a real client, level 10 and with a family unless told. */
export async function join(
  t: TestServer,
  options: { level?: number; family?: boolean } = {},
): Promise<Bot> {
  const who = await character(t, `line${++names}@example.com`);
  const res = await fetch(t.server.url('/api/accounts/ticket'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: who.cookie },
    body: '{}',
  });
  const { ticket } = (await res.json()) as { ticket: string };
  const client = new GameClient();
  clients.push(client);
  const bot: Bot = { seen: 0, lastAnswer: 0, id: who.id, entity: 0, dialogs: [], answers: [] };
  client.on(enteredWorld, (m) => (bot.entity = m.entity));
  client.on(dialogMessage, (m) => void bot.dialogs.push(m));
  client.register(enterWorld, answerMessage, actMessage);
  await client.connect({ url: t.server.wsUrl(), clientBuild: 1, token: ticket });
  client.send(enterWorld, { characterId: who.id });
  client.flush();
  await until(() => bot.entity !== 0 && apis.events.state.loaded(who.id), 5000, 'entered');
  await apis.chars.progress.setLevel(who.id, options.level ?? 10);
  if (options.family !== false) await apis.classes.service.setJob(who.id, BASE_JOBS.whetborn);
  await apis.quests.entered(who.id);
  bots.set(bot, client);
  // The waking scene (E1) runs for a new player on the shore: read it, so the player is free.
  await until(() => bot.dialogs.length > 0, 2000, 'the waking scene').catch(() => undefined);
  await play(bot, [], () => apis.events.runs(who.id).length === 0);
  // Newcomers wake on the shore (owner, 20 November); the line is played from Tidewick.
  apis.world.moveTo(bot.entity, apis.world.field(MAPS.tidewick).id, TIDEWICK_SPAWN);
  const space = apis.world.spaceOf(bot.entity)!.id;
  await until(() => apis.events.entityOf(space, LINE.events.gangway) !== undefined, 5000, 'events');
  return bot;
}
const bots = new Map<Bot, GameClient>();

/** Signs up and makes a character; gives the cookie and its id. */
async function character(t: TestServer, email: string): Promise<{ cookie: string; id: number }> {
  const cookie = await signUp(t, email);
  const res = await fetch(t.server.url('/api/characters'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ name: `Line${names}`, appearance: LOOK }),
  });
  const { character: made } = (await res.json()) as { character: { id: number } };
  return { cookie, id: made.id };
}

export const mapOf = (b: Bot) => apis.world.instance(apis.world.spaceOf(b.entity)!.id)!.mapId;
export const posOf = (b: Bot) => apis.world.position(b.entity)!;

/**
 * Answers a player’s dialogue boxes as they come: a text box is read, a question is answered
 * by the first of `picks` whose text its choices hold (or the last choice). Stops when `done`.
 */
export async function play(
  b: Bot,
  picks: string[],
  done: () => boolean,
  ms = 12_000,
): Promise<void> {
  const client = bots.get(b)!;
  await until(
    () => {
      // One answer at a time, a little apart: the server limits how fast a client answers.
      if (b.seen < b.dialogs.length && Date.now() - b.lastAnswer > 150) {
        const d = b.dialogs[b.seen++]!;
        b.lastAnswer = Date.now();
        let answer = 0;
        if (d.kind === 1) {
          const texts = d.choices.map((c) => OPENING_STRINGS[c] ?? c);
          const want = picks.shift();
          answer = want === undefined ? texts.length - 1 : texts.findIndex((t) => t.includes(want));
          if (answer < 0) throw new Error(`no choice "${want}" in ${JSON.stringify(texts)}`);
          b.answers.push(texts[answer]!);
        }
        client.send(answerMessage, { run: d.run, answer });
        client.flush();
      }
      return done();
    },
    ms,
    'the script to finish',
  );
}

export const state = (b: Bot, quest: number) =>
  apis.quests.viewState(b.id, apis.quests.quest(quest)!);

/** Walks the bot to the gangway and uses it, as a player presses the action key. */
export function useGangway(b: Bot): void {
  const g = apis.events.entityOf(apis.world.spaceOf(b.entity)!.id, LINE.events.gangway)!;
  expect(g).toBeDefined();
  // On the pier, a step short of the gangway, wherever the town puts it.
  const plank = apis.world.position(g)!;
  apis.movement.teleport(b.entity, plank.x, plank.y - 0.9 * 32);
  const client = bots.get(b)!;
  client.send(actMessage, { entity: g });
  client.flush();
}
