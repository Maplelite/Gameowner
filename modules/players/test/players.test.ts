import type { GameClient } from '@mmorpg/client-core';
import friends, { type FriendsApi } from '@mmorpg/module-friends';
import { afterEach, describe, expect, it } from 'vitest';
import type { TestServer } from '../../../tests/support/server.js';
import { playerSettingsSchema } from '../src/index.js';
import { askProfile, shareGear } from '../src/client.js';
import { join, MODULES, probe, settle, start, ticksUntil, type Reach } from './support.js';

let ts: TestServer;
let r: Reach;
const clients: GameClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await ts.server.stop();
});

const boot = async () => {
  ts = await start([...MODULES, probe((x) => (r = x))]);
};

/** Gives a character the sword and puts it on. */
const wear = async (id: number) => {
  const done = await r.inventory.add(id, [{ item: 1 }], { reason: 'test' });
  await r.inventory.equip(id, 'equipment', done.value![0]!.slot, undefined);
};

const names = (j: { roster: Map<number, { name: string }> }) =>
  [...j.roster.values()].map((e) => e.name).sort();

describe('the roster of a map', () => {
  it('lists every player on the map to each of them, themselves too', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2 && bob.roster.size === 2, 'both lists');
    expect(names(ann)).toEqual(['Ann', 'Bob']);
    expect(names(bob)).toEqual(['Ann', 'Bob']);
    expect(ann.roster.get(bob.id)).toMatchObject({ entity: bob.entity, level: 1, facts: [] });
  });

  it('keeps players on another map apart, and follows a move', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    r.world.moveTo(bob.entity, r.world.field(2).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => ann.roster.size === 1 && bob.roster.size === 1, 'split');
    expect(names(ann)).toEqual(['Ann']);
    expect(names(bob)).toEqual(['Bob']);
    r.world.moveTo(bob.entity, r.world.field(1).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => ann.roster.size === 2 && bob.roster.size === 2, 'together');
  });

  it('drops a player who leaves the world', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    bob.client.close();
    await ticksUntil(ts, () => ann.roster.size === 1, 'gone');
    expect(names(ann)).toEqual(['Ann']);
    expect(r.players.count).toBe(1);
  });

  it('sends facts others add, and the change when they change', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    r.guilds.set(bob.id, 'Night Owls');
    r.players.refresh();
    await ticksUntil(
      ts,
      () => ann.roster.get(bob.id)?.facts.some((f) => f.key === 'guild') === true,
      'guild fact',
    );
    expect(ann.roster.get(bob.id)?.facts).toEqual([{ key: 'guild', value: 'Night Owls' }]);
    expect(ann.roster.get(ann.id)?.facts).toEqual([]);
    r.guilds.delete(bob.id);
    r.players.refresh();
    await ticksUntil(ts, () => ann.roster.get(bob.id)?.facts.length === 0, 'fact gone');
  });
});

/** Gives a character's account a staff role before it plays. */
const staff = (role: string) => async (characterId: number) => {
  const name = (await r.chars.service.get(characterId))!.name;
  const c = await r.chars.service.findByName(name);
  await r.accounts.service.setRole(c!.accountId, role, true);
};

describe('the tag look (B7.6b)', () => {
  it('sends the game look as a player enters, and again when the settings change', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    await ticksUntil(ts, () => ann.style !== undefined, 'style');
    expect(ann.style).toMatchObject({
      textSize: 11,
      boxOpacity: 0.62,
      showLevel: false,
      showGuild: true,
      badgesOn: true,
      defaults: { mine: true, others: true, monsters: true },
    });
    await ts.server.settings.set('players', {
      nameTags: { partyColor: '#112233', textSize: 14, showLevel: true },
      badgesOn: false,
    });
    await ticksUntil(ts, () => ann.style?.textSize === 14, 'new style');
    expect(ann.style).toMatchObject({
      colors: { party: '#112233' },
      showLevel: true,
      badgesOn: false,
    });
  });

  it('rejects a colour that is not #rrggbb', () => {
    expect(playerSettingsSchema.safeParse({ nameTags: { partyColor: 'red' } }).success).toBe(false);
    expect(
      playerSettingsSchema.safeParse({ staff: [{ role: 'gm', textColor: '#12' }] }).success,
    ).toBe(false);
    expect(playerSettingsSchema.safeParse({}).success).toBe(true);
  });

  it('gives staff their role colours and tells others only the colours, never the role', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients, staff('gm'));
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2 && bob.roster.size === 2, 'both');
    const seen = bob.roster.get(ann.id)!;
    expect(seen.text).toBe('#8dffb0');
    expect(seen.box).toBe('#0b3320');
    expect(bob.roster.get(bob.id)).toMatchObject({ text: '', box: '' });
    // No role name, account or email travels in the entry.
    expect(JSON.stringify(seen)).not.toMatch(/example\.com|"gm"|admin/);
  });

  it('lets every staff role have its own colours, the first listed role winning, and follows an edit', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients, async (id) => {
      await staff('admin')(id);
      await staff('gm')(id);
    });
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => bob.roster.get(ann.id)?.text === '#ffd24a', 'admin colour');
    await ts.server.settings.set('players', {
      staff: [
        { role: 'gm', textColor: '#010203', boxColor: '#040506', badge: 'staff.gm' },
        { role: 'admin', textColor: '#ffd24a', boxColor: '#3a2a00' },
      ],
    });
    await ticksUntil(ts, () => bob.roster.get(ann.id)?.text === '#010203', 'edited colour');
    expect(bob.roster.get(ann.id)).toMatchObject({ box: '#040506', badges: ['staff.gm'] });
  });

  it('sends the badges modules give, and a label ring frame and colour', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => bob.roster.size === 2, 'both');
    expect(bob.roster.get(ann.id)).toMatchObject({ badges: [], frame: '', frameColor: '' });
    r.badges.set(ann.id, 'honor.rank3');
    r.rings.set(ann.id, { frame: 'ui/ring.png', color: '#ff00ff' });
    r.players.refresh();
    await ticksUntil(ts, () => bob.roster.get(ann.id)?.badges.length === 1, 'badge');
    expect(bob.roster.get(ann.id)).toMatchObject({
      badges: ['honor.rank3'],
      frame: 'ui/ring.png',
      frameColor: '#ff00ff',
    });
    // A ring colour that is not a colour is dropped; the frame stays.
    r.rings.set(ann.id, { frame: 'ui/ring.png', color: 'javascript:1' });
    r.players.refresh();
    await ticksUntil(ts, () => bob.roster.get(ann.id)?.frameColor === '', 'bad colour dropped');
    r.badges.delete(ann.id);
    r.rings.delete(ann.id);
    r.players.refresh();
    await ticksUntil(ts, () => bob.roster.get(ann.id)?.badges.length === 0, 'badge gone');
    expect(bob.roster.get(ann.id)?.frame).toBe('');
  });
});

describe('a profile', () => {
  it('shows name, level, job, look and worn gear of a player on the map', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    await wear(bob.id);
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'profile');
    const p = ann.profiles[0]!;
    expect(p).toMatchObject({ ok: true, name: 'Bob', level: 1, gearShared: true });
    expect(p.gear.map((g) => g.item)).toEqual([1]);
    expect(p.look.length).toBeGreaterThan(0);
  });

  it('keeps gear back when the player turned sharing off, and never sends private data', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    await wear(bob.id);
    bob.client.send(shareGear, { on: false });
    bob.client.flush();
    await ticksUntil(ts, () => !r.players.shares(bob.id), 'choice kept');
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'profile');
    const p = ann.profiles[0]!;
    expect(p).toMatchObject({ ok: true, gearShared: false, gear: [] });
    // Only these fields exist, and no account, email, gold or bag is among them.
    expect(Object.keys(p).sort()).toEqual(
      [
        'character',
        'facts',
        'gear',
        'gearShared',
        'job',
        'level',
        'look',
        'messageKey',
        'name',
        'ok',
      ].sort(),
    );
    expect(JSON.stringify(p)).not.toContain('example.com');
    // The owner of the gear still sees it.
    bob.client.send(askProfile, { character: bob.id });
    bob.client.flush();
    await ticksUntil(ts, () => bob.profiles.length === 1, 'own profile');
    expect(bob.profiles[0]!.gear).toHaveLength(1);
  });

  it('names the job when the player has one', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    await r.ctx.modules
      .api<{ service: { setJob(id: number, job: number): Promise<unknown> } }>('classes')!
      .service.setJob(bob.id, 1);
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'profile');
    expect(ann.profiles[0]!.job).toBe('job.knight');
  });

  it('refuses a player on another map who is not a friend, and allows a friend', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    r.world.moveTo(bob.entity, r.world.field(2).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => ann.roster.size === 1, 'apart');
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'refusal');
    expect(ann.profiles[0]).toMatchObject({
      ok: false,
      messageKey: 'players.error.too_far',
      name: '',
      gear: [],
    });
    r.friends.add(`${ann.id}>${bob.id}`);
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 2, 'friend answer');
    expect(ann.profiles[1]).toMatchObject({ ok: true, name: 'Bob' });
  });

  it('answers that a player who left is gone', async () => {
    await boot();
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 2, 'both');
    const bobId = bob.id;
    bob.client.close();
    await ticksUntil(ts, () => ann.roster.size === 1, 'gone');
    ann.client.send(askProfile, { character: bobId });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'answer');
    expect(ann.profiles[0]).toMatchObject({ ok: false, messageKey: 'players.error.gone' });
    await settle(ts);
  });

  it('limits floods: the request has its own rate limit', async () => {
    await boot();
    const limit = ts.server.transport.messages.get(
      ts.server.transport.messages.table().find((m) => m.name === 'players.profile-ask')!.id,
    )!.def.rateLimit;
    expect(limit).toEqual({ perSecond: 2, burst: 4 });
  });
});

describe('with the real friends module (Review D77)', () => {
  it('lets a friend look at a profile from another map, and still refuses anyone else', async () => {
    ts = await start([...MODULES, friends, probe((x) => (r = x))]);
    const ann = await join(ts, 'ann@example.com', clients);
    const bob = await join(ts, 'bob@example.com', clients);
    const cat = await join(ts, 'cat@example.com', clients);
    await ticksUntil(ts, () => ann.roster.size === 3, 'all three');
    const api = r.ctx.modules.api<FriendsApi>('friends')!;
    await api.request(ann.id, 'Bob');
    await api.accept(bob.id, ann.id);
    expect(api.areFriends(ann.id, bob.id)).toBe(true);
    r.world.moveTo(bob.entity, r.world.field(2).id, { x: 100, y: 100 });
    await ticksUntil(ts, () => ann.roster.size === 2, 'apart');
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 1, 'friend answer');
    expect(ann.profiles[0]).toMatchObject({ ok: true, name: 'Bob' });
    // Cat is on Ann's map, so she may look; Bob's friend list is not hers to use either way.
    cat.client.send(askProfile, { character: bob.id });
    cat.client.flush();
    await ticksUntil(ts, () => cat.profiles.length === 1, 'refusal');
    expect(cat.profiles[0]).toMatchObject({ ok: false, messageKey: 'players.error.too_far' });
    // Unfriended: refused again.
    await api.remove(ann.id, bob.id);
    ann.client.send(askProfile, { character: bob.id });
    ann.client.flush();
    await ticksUntil(ts, () => ann.profiles.length === 2, 'refusal after unfriending');
    expect(ann.profiles[1]).toMatchObject({ ok: false, messageKey: 'players.error.too_far' });
  });
});

describe('the settings screen', () => {
  it('says factsMs waits for a restart, since its job’s interval is read at start', async () => {
    await boot();
    expect((await ts.server.configAdmin.group('players'))!.restart).toEqual(['factsMs']);
  });
});
