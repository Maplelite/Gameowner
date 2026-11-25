import { afterEach, describe, expect, it } from 'vitest';
import type { GameClient } from '@mmorpg/client-core';
import { standardEvents } from '@mmorpg/sdk';
import pvp, { pvpZones } from '@mmorpg/module-pvp';
import { pvpNoticeMessage, pvpStateMessage, type PvpStateView } from '@mmorpg/module-pvp/client';
import type { TestServer } from '../../../tests/support/server.js';
import { content, join, MODULES, probe, reach, settle, start, ticksUntil } from './support.js';

/**
 * pvp's word for one player reaches that player's chat as a system line (D86): here the
 * warning on entering PvP land and on leaving it, through a real connection.
 */

let ts: TestServer | undefined;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts?.server.stop();
  ts = undefined;
});

describe('pvp lines in chat', () => {
  it('a player walking onto a PvP map reads the warning, and another on leaving', async () => {
    ts = await start(
      [...MODULES, pvp, probe],
      [...content(), [pvpZones, { map: 2, rule: 'normal' }]],
    );
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    reach.world.moveTo(ana.entity, reach.world.field(2).id, { x: 100, y: 100 });
    await settle(ts);
    await ticksUntil(
      ts,
      () => ana.heard.lines.some((l) => l.text === 'pvp.warning.enter'),
      'the warning',
    );
    const line = ana.heard.lines.find((l) => l.text === 'pvp.warning.enter')!;
    expect(line).toMatchObject({ channel: 'system', key: true });
    reach.world.moveTo(ana.entity, reach.world.field(1).id, { x: 100, y: 100 });
    await settle(ts);
    await ticksUntil(
      ts,
      () => ana.heard.lines.some((l) => l.text === 'pvp.warning.leave'),
      'the leave line',
    );
    // Only the player who moved hears it.
    expect(bob.heard.lines.some((l) => l.text.startsWith('pvp.'))).toBe(false);
  });

  it('the PvP window hears a kill: who defeated whom, on both sides, and the warning shows on screen', async () => {
    ts = await start(
      [...MODULES, pvp, probe],
      [...content(), [pvpZones, { map: 2, rule: 'normal' }]],
    );
    const ana = await join(ts, 'ana@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const states = new Map<string, PvpStateView[]>([
      ['ana', []],
      ['bob', []],
    ]);
    const onScreen: string[] = [];
    ana.client.on(pvpStateMessage, (m) => void states.get('ana')!.push(m));
    bob.client.on(pvpStateMessage, (m) => void states.get('bob')!.push(m));
    ana.client.on(pvpNoticeMessage, (m) => void onScreen.push(m.messageKey));
    for (const p of [ana, bob]) {
      reach.world.moveTo(p.entity, reach.world.field(2).id, { x: 100, y: 100 });
    }
    await settle(ts);
    await ticksUntil(ts, () => onScreen.includes('pvp.warning.enter'), 'the on-screen warning');
    ts.server.events.emit(standardEvents.entityKilled.name, {
      spaceId: reach.world.field(2).id,
      target: bob.entity,
      killer: ana.entity,
      contributors: [{ entity: ana.entity, damage: 100 }],
      characterId: bob.characterId,
    });
    const last = (who: string) => states.get(who)!.at(-1);
    await ticksUntil(
      ts,
      () => (last('ana')?.kills.length ?? 0) > 0 && (last('bob')?.kills.length ?? 0) > 0,
      'both windows',
    );
    expect(last('ana')!.kills[0]).toMatchObject({ killer: 'Ana', victim: 'Bob', mine: true });
    expect(last('bob')!.kills[0]).toMatchObject({ killer: 'Ana', victim: 'Bob', mine: false });
    await ticksUntil(
      ts,
      () => bob.heard.lines.some((l) => l.text === 'pvp.kill.defeated_by'),
      'the line to the victim',
    );
  });
});
