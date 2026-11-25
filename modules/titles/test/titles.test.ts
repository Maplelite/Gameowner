import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineModule, type ContentRow } from '@mmorpg/sdk';
import players, { type PlayersApi } from '@mmorpg/module-players';
import type { CharactersApi } from '@mmorpg/module-characters';
import { lineMessage } from '@mmorpg/module-chat';
import type { GameClient } from '@mmorpg/client-core';
import titles, { titleDefs, type TitleDef, type TitlesApi } from '../src/index.js';
import { TitlesClient } from '../src/client.js';
import { content, join, MODULES, ticksUntil } from '../../mail/test/support.js';
import { resetDatabase } from '../../../tests/support/db.js';
import { testServer, type TestServer } from '../../../tests/support/server.js';

/**
 * Titles (C5, owner, 18 November): the top of a board earns a title, checked each day and lost on
 * dropping out; an achievement (a level reached) is kept; a given title is kept; the player shows
 * one or none, which name tags carry; a title's news is a chat line.
 */

let ts: TestServer;
let api: TitlesApi;
let chars: CharactersApi;
let playersApi: PlayersApi;
const clients: GameClient[] = [];

const probe = defineModule({
  manifest: {
    id: 'titles-probe',
    version: '1.0.0',
    layer: 'social',
    requires: { titles: '^0.1.0', characters: '^0.1.0', players: '^0.1.0' },
  },
  start(c) {
    api = c.modules.api<TitlesApi>('titles')!;
    chars = c.modules.api<CharactersApi>('characters')!;
    playersApi = c.modules.api<PlayersApi>('players')!;
  },
});

const def = (over: Partial<TitleDef> & { id: number; name: string }): TitleDef => ({
  color: '',
  rule: 'given',
  board: 'level',
  top: 1,
  job: null,
  value: 0,
  ...over,
});

beforeAll(async () => {
  await resetDatabase();
  ts = testServer([...MODULES, players, titles, probe]);
  await ts.server.start();
  const rows: [unknown, unknown][] = [
    ...content(),
    [
      titleDefs,
      def({ id: 1, name: 'the Ascendant', rule: 'board', board: 'level', color: '#ffcc00' }),
    ],
    [titleDefs, def({ id: 2, name: 'Seasoned', rule: 'level', value: 5 })],
    [titleDefs, def({ id: 3, name: 'Cat’s Friend' })],
  ];
  for (const [d, row] of rows) {
    const type = d as typeof titleDefs;
    await ts.server.content.saveDraft(type, type.schema.parse(row) as ContentRow<typeof type>, {
      author: 'test',
    });
  }
  const r = await ts.server.content.publish({ author: 'test' });
  expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
}, 120_000);

afterAll(async () => {
  for (const c of clients) c.close();
  await ts?.server.stop();
});

describe('titles', () => {
  it('a board title goes to the top and moves when another passes; achievements and given titles stay', async () => {
    const ana = await join(ts, 'ana@example.com', clients);
    const bo = await join(ts, 'bovy@example.com', clients);
    const anaTitles = new TitlesClient(ana.client);
    const lines: string[] = [];
    ana.client.on(lineMessage, (l) => lines.push(l.text));

    await chars.progress.setLevel(ana.id, 6);
    await chars.progress.setLevel(bo.id, 3);
    await api.checkBoards();
    expect(await api.earned(ana.id)).toEqual([1]);
    expect(await api.earned(bo.id)).toEqual([]);
    await ticksUntil(ts, () => lines.includes('titles.earned'), 'the news line');

    // An achievement on reaching a level; kept.
    await api.leveled(ana.id, 6);
    expect((await api.earned(ana.id)).sort()).toEqual([1, 2]);

    // Shown under the name: the name tag's fact, with its colour.
    anaTitles.show(1);
    ana.client.flush();
    await ticksUntil(ts, () => api.fact(ana.id) === 'the Ascendant', 'shown');
    expect(api.colorFact(ana.id)).toBe('#ffcc00');
    await ticksUntil(ts, () => anaTitles.view.shown === 1, 'the state');
    // A title not earned cannot be shown.
    anaTitles.show(3);
    ana.client.flush();
    // Refused without a word: nothing changes.
    await new Promise((r) => setTimeout(r, 300));
    expect(api.fact(ana.id)).toBe('the Ascendant');

    // Bo passes Ana: the next check moves the board title; Ana keeps her achievement.
    await chars.progress.setLevel(bo.id, 9);
    await api.checkBoards();
    expect(await api.earned(bo.id)).toEqual([1]);
    expect(await api.earned(ana.id)).toEqual([2]);
    expect(api.fact(ana.id)).toBeUndefined();
    await ticksUntil(ts, () => lines.includes('titles.lost'), 'the lost line');

    // Given titles stay through the boards' checks.
    await api.grant(ana.id, 3);
    await api.checkBoards();
    expect((await api.earned(ana.id)).sort()).toEqual([2, 3]);
    anaTitles.show(0);
    ana.client.flush();
    await ticksUntil(ts, () => anaTitles.view.shown === 0, 'none shown');
    expect(playersApi).toBeDefined();

    // A deleted character's titles go.
    await api.purge(ana.id);
    expect(await api.earned(ana.id)).toEqual([]);
  });

  it('refuses a title whose rule needs a value it lacks', async () => {
    await ts.server.content.saveDraft(
      titleDefs,
      titleDefs.schema.parse(def({ id: 9, name: 'Nothing', rule: 'quest' })) as ContentRow<
        typeof titleDefs
      >,
      { author: 'test' },
    );
    const r = await ts.server.content.publish({ author: 'test' });
    expect(r.issues.filter((i) => i.severity === 'error').map((i) => i.message)).toEqual([
      'Title 9 needs a value for its rule (quest)',
    ]);
    await ts.server.content.deleteDraft(titleDefs, 9, 'test');
  });
});
