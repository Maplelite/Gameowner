import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import type { HttpRoute } from '@mmorpg/sdk';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  ts = testServer(
    await loadEnabledModules(sources, [
      ...(await readModulesFile(resolve(root, 'modules.json'))),
      // Cut from the game (owner, 25 November) but still in the tree: this check covers every
      // built-in module's client messages, dormant ones included.
      'factions',
      'wanted',
    ]),
  );
  await ts.server.start();
});

afterAll(async () => {
  await ts.server.stop();
});

/**
 * What a modified client can send (B3.1b): every message a client may send, and every
 * route that writes and that a player can reach (public, or signed in with no staff
 * permission), of the built-in modules. Each has its own rate limit; what the server
 * checks for each is listed in modules/security/README.md. A new client message or player
 * route fails here until it has a limit and is added to the list.
 */
describe('server-side checks of client input (B3.1b)', () => {
  it('gives every client message of the built-in modules its own rate limit', () => {
    const messages = ts.server.transport.messages;
    const fromClients = messages
      .table()
      .map((m) => messages.get(m.id)!.def)
      .filter((d) => d.direction !== 'server');
    expect(fromClients.filter((d) => !d.rateLimit).map((d) => d.name)).toEqual([]);
    expect(fromClients.map((d) => d.name).sort()).toEqual([
      'auction.buy',
      'auction.cancel',
      'auction.close',
      'auction.history-ask',
      'auction.list',
      'auction.mine-ask',
      'auction.search',
      'cash-shop.buy',
      'cash-shop.choices-ask',
      'cash-shop.dye-close',
      'cash-shop.dye-do',
      'cash-shop.history-ask',
      'cash-shop.limit',
      'cash-shop.noticed',
      'cash-shop.open',
      'cash-shop.put',
      'cash-shop.redeem',
      'cash-shop.take',
      'cash-shop.wish',
      'characters.respawn',
      'chat.say',
      'combat.attack',
      'core-world.use-portal',
      'crafting.cancel',
      'crafting.close',
      'crafting.craft',
      'crafting.disassemble',
      'crafting.gather',
      'crafting.refresh',
      'enhancement.apply',
      'enhancement.preview',
      'events.act',
      'events.answer',
      'friends.accept',
      'friends.block',
      'friends.cancel',
      'friends.group',
      'friends.note',
      'friends.refuse',
      'friends.remove',
      'friends.request',
      'friends.unblock',
      'guilds.accept',
      'guilds.answer',
      'guilds.apply',
      'guilds.buy-slots',
      'guilds.center-close',
      'guilds.create',
      'guilds.decline',
      'guilds.disband',
      'guilds.invite',
      'guilds.kick',
      'guilds.learn-skill',
      'guilds.leave',
      'guilds.master',
      'guilds.rank',
      'guilds.ranks',
      'guilds.set-notice',
      'guilds.set-symbol',
      'guilds.symbol-get',
      'inventory.active-ammo',
      'inventory.close-storage',
      'inventory.deposit',
      'inventory.drop',
      'inventory.equip',
      'inventory.hand-in',
      'inventory.move',
      'inventory.sort',
      'inventory.split',
      'inventory.storage-gold',
      'inventory.unequip',
      'inventory.use',
      'inventory.use-item',
      'inventory.withdraw',
      'items.wear-costume',
      'loot.pickup',
      'mail.claim',
      'mail.claim-all',
      'mail.close',
      'mail.delete',
      'mail.open',
      'mail.read',
      'mail.send',
      'movement.input',
      'npcs.close',
      'npcs.role',
      'npcs.talk',
      'parties.accept',
      'parties.decline',
      'parties.disband',
      'parties.invite',
      'parties.kick',
      'parties.lead',
      'parties.leave',
      'parties.loot-rule',
      'pets.dismiss',
      'pets.open',
      'pets.rename',
      'pets.summon',
      'pets.turn-in',
      'pets.upgrade',
      'players.profile-ask',
      'players.share-gear',
      'quests.abandon',
      'quests.accept',
      'quests.close',
      'quests.open',
      'quests.track',
      'quests.turn-in',
      'season-pass.buy',
      'season-pass.open',
      'sessions.enter',
      'sessions.resume',
      'shops.buy',
      'shops.buyback',
      'shops.close',
      'shops.refresh',
      'shops.sell',
      'skills.cancel',
      'skills.cast',
      'skills.cast-at',
      'skills.cast-on',
      'skills.hotbar-set',
      'skills.hotbar-swap',
      'skills.release',
      'status-effects.cancel',
      'targeting.clear',
      'targeting.cycle',
      'targeting.select',
      'themes.choose',
      'titles.show',
      'trade.accept',
      'trade.cancel',
      'trade.confirm',
      'trade.decline',
      'trade.lock',
      'trade.offer',
      'trade.request',
      'wanted.close',
      'wanted.post',
    ]);
  });

  it('rate-limits every route a player can write through', () => {
    const routes = (ts.server.http as unknown as { routes: Map<string, { route: HttpRoute }[]> })
      .routes;
    const open: string[] = [];
    const unlimited: string[] = [];
    // Reads that write too: the provider sign-in's pages keep states, call the provider,
    // start sessions and count failures (B3.1c).
    const writingReads: string[] = [];
    for (const [module, list] of routes) {
      for (const { route } of list) {
        if (route.permission) continue;
        const name = `${route.method} /api/${module}${route.path}`;
        if (route.method === 'GET') {
          if (module !== 'accounts' || !route.path.startsWith('/oauth/')) continue;
          writingReads.push(name);
        } else open.push(name);
        if (!route.rateLimit) unlimited.push(name);
      }
    }
    expect(unlimited).toEqual([]);
    expect(writingReads.sort()).toEqual([
      'GET /api/accounts/oauth/:provider/callback',
      'GET /api/accounts/oauth/:provider/start',
      'GET /api/accounts/oauth/pending',
      'GET /api/accounts/oauth/providers',
    ]);
    expect(open.sort()).toEqual([
      'POST /api/accounts/consent',
      'POST /api/accounts/delete',
      'POST /api/accounts/delete/cancel',
      'POST /api/accounts/delete/confirm',
      'POST /api/accounts/delete/request',
      'POST /api/accounts/login',
      'POST /api/accounts/logout',
      'POST /api/accounts/oauth/:provider/delete',
      'POST /api/accounts/oauth/:provider/link',
      'POST /api/accounts/oauth/:provider/nonce',
      'POST /api/accounts/oauth/:provider/token',
      'POST /api/accounts/oauth/:provider/unlink',
      'POST /api/accounts/oauth/finish',
      'POST /api/accounts/password/forgot',
      'POST /api/accounts/password/reset',
      'POST /api/accounts/register',
      'POST /api/accounts/rotate',
      'POST /api/accounts/second-password',
      'POST /api/accounts/second-password/forgot',
      'POST /api/accounts/second-password/remove',
      'POST /api/accounts/second-password/reset',
      'POST /api/accounts/second-password/verify',
      'POST /api/accounts/ticket',
      'POST /api/accounts/totp/enable',
      'POST /api/accounts/totp/setup',
      'POST /api/accounts/totp/verify',
      'POST /api/accounts/trusted-devices/remove',
      'POST /api/accounts/trusted-devices/remove-all',
      'POST /api/accounts/verify',
      'POST /api/accounts/verify/resend',
      'POST /api/characters/',
      'POST /api/characters/:id/allocate',
      'POST /api/characters/:id/delete',
      'POST /api/characters/:id/reset-ap',
      'POST /api/characters/:id/restore',
      'POST /api/characters/roll',
      'POST /api/classes/:id/advance',
      'POST /api/skills/:id/learn',
      'PUT /api/characters/:id/auto-assign',
      'PUT /api/skills/:id/hotbar',
    ]);
  });
});
