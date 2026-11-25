import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules, readModulesFile } from '@mmorpg/core';
import { defineModule, type ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { resetDatabase } from '../support/db.js';
import { testServer, type TestServer } from '../support/server.js';
import { signUp, TEST_PASSWORD } from '../support/accounts.js';
import { CookieJar, FakeProvider, providerTrip } from '../support/oidc.js';
import { base32Decode, totp } from '@mmorpg/module-accounts';

const root = resolve(import.meta.dirname, '../..');
let ts: TestServer;
let fake: FakeProvider;
let chars: CharactersApi;
let probeCtx: ModuleContext;
/** What this test asks of skills. */
let skills: {
  grant(characterId: number, tier: number, points: number): Promise<void>;
  learn(characterId: number, skillId: number): Promise<unknown>;
  raiseMasterLevel(
    characterId: number,
    skillId: number,
    rule: { to: number; successPercent: number; requiredSkillLevel: number },
  ): Promise<unknown>;
  setHotbar(
    characterId: number,
    slot: number,
    entry: { kind: 'skill'; ref: number },
  ): Promise<unknown>;
};
/** What this test asks of items: the collection list and the shared wardrobe. */
let items: {
  collection: {
    collect(characterId: number, category: string, itemId: number): Promise<unknown>;
    wearCostume(characterId: number, itemId: number, on: boolean): Promise<unknown>;
  };
};

/** What this test asks of loot: a personal rate (a coupon, B5.7b). */
let loot: {
  rates: { set(characterId: number, kind: 'exp', multiplier: number, ms: number): Promise<void> };
};

/** What this test asks of inventory: a bag, the account's storage and the character's. */
let inventory: {
  add(
    characterId: number,
    stacks: { item: number; quantity: number }[],
    options: { reason: string; request?: string },
  ): Promise<unknown>;
  storage: {
    deposit(
      characterId: number,
      tab: string,
      slot: number,
      n: number,
      options?: { box?: 'storage' | 'bank' },
    ): Promise<unknown>;
  };
};

/** Reaches the module APIs, to give the character rows in as many tables as it can. */
const probe = defineModule({
  manifest: {
    id: 'privacy-probe',
    version: '1.0.0',
    layer: 'gameplay',
    requires: {
      characters: '^0.1.0',
      skills: '^0.1.0',
      items: '^0.1.0',
      inventory: '^0.1.0',
      loot: '^0.1.0',
    },
  },
  start(ctx) {
    probeCtx = ctx;
    chars = ctx.modules.api<CharactersApi>('characters')!;
    skills = ctx.modules.api<typeof skills>('skills')!;
    items = ctx.modules.api<typeof items>('items')!;
    inventory = ctx.modules.api<typeof inventory>('inventory')!;
    loot = ctx.modules.api<typeof loot>('loot')!;
  },
});

beforeAll(async () => {
  await resetDatabase();
  const sources = await discoverModules([resolve(root, 'modules')]);
  const enabled = await loadEnabledModules(sources, [
    ...(await readModulesFile(resolve(root, 'modules.json'))),
    // Cut from the game (owner, 25 November) but still in the tree: their tables are part of what
    // a deleted character must leave behind, so they are loaded here.
    'factions',
    'wanted',
  ]);
  ts = testServer([...enabled, probe], { secretsKey: randomBytes(32).toString('base64') });
  await ts.server.start();
  // A sign-in provider (B3.1c), so the account links one.
  fake = await FakeProvider.start();
  await ts.server.settings.set('accounts', {
    publicUrl: ts.server.url(''),
    signIn: { other: fake.settings() },
  });
  await ts.server.configAdmin.setSecret(
    'accounts',
    'signIn.other.clientSecret',
    fake.clientSecret,
    'test',
  );
});

afterAll(async () => {
  await ts.server.stop();
  await fake?.close();
});

/** Columns that name an account or a character, in every table of every enabled module. */
const IDENTITY = [
  'account_id',
  'character_id',
  'target_id',
  'actor_id',
  'holder_id',
  'leader_character_id',
  'other_id',
];
/** Of those, the ones that hold an account id. */
const ACCOUNT_COLUMNS = new Set(['account_id', 'holder_id', 'uploaded_by_id']);

async function identityColumns(): Promise<string[]> {
  const rows = await ts.server.db.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND column_name = ANY($1)
     ORDER BY table_name, column_name`,
    [[...IDENTITY, 'uploaded_by_id']],
  );
  return rows.map((r) => `${r.table_name}.${r.column_name}`);
}

async function post(cookie: string, path: string, body: unknown, method = 'POST') {
  const res = await fetch(ts.server.url(path), {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

/** The identity columns that have a row for the account (or its character). */
async function present(accountId: number, characterId: number): Promise<string[]> {
  const out: string[] = [];
  for (const column of await identityColumns()) {
    const [table, name] = column.split('.') as [string, string];
    const value = ACCOUNT_COLUMNS.has(name) ? accountId : characterId;
    const [row] = await ts.server.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE ${name} = $1`,
      [value],
    );
    if (row!.n > 0) out.push(column);
  }
  return out;
}

/** Every text and JSON column of every table that holds the email or one of the names. */
async function mentions(email: string, names: string[]): Promise<string[]> {
  const word = `\\m(${names.join('|')})\\M`;
  const columns = await ts.server.db.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND data_type IN ('text', 'jsonb', 'character varying')
     ORDER BY table_name, column_name`,
  );
  const out: string[] = [];
  for (const { table_name: t, column_name: c } of columns) {
    const [row] = await ts.server.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${t} WHERE strpos(lower(${c}::text), $1) > 0 OR ${c}::text ~ $2`,
      [email, word],
    );
    if (row!.n > 0) out.push(`${t}.${c}`);
  }
  return out;
}

/**
 * B3.2b: a player deletes their account in the game and its data is purged after the
 * recovery window, from every module that keeps any (design 2.26.7, the Play data-safety
 * answers in docs/legal/play-data-safety.md).
 */
describe('purging a deleted account (B3.2b)', () => {
  it('knows every table that names an account or a character', async () => {
    // A new table with one of these columns fails here until its module drops its rows on
    // account.purged or character.purged, and the data-safety answers say what it keeps.
    expect(await identityColumns()).toEqual([
      'accounts_identities.account_id',
      'accounts_oauth_pending.account_id',
      'accounts_oauth_states.account_id',
      'accounts_roles.account_id',
      'accounts_sessions.account_id',
      'accounts_tokens.account_id',
      'accounts_trusted_devices.account_id',
      'auction_listings.character_id',
      'auction_slots.character_id',
      'cash_shop_code_tries.account_id',
      'cash_shop_code_uses.account_id',
      'cash_shop_ledger.account_id',
      'cash_shop_ledger.character_id',
      'cash_shop_locker.account_id',
      'cash_shop_rolls.account_id',
      'cash_shop_rolls.character_id',
      'cash_shop_wallets.account_id',
      'cash_shop_wish.account_id',
      'character_ap_auto.character_id',
      'character_ap_spent.character_id',
      'character_appearance.character_id',
      'character_fame_log.actor_id',
      'character_fame_log.target_id',
      'character_gold_log.character_id',
      'character_hotbar.character_id',
      'character_old_names.character_id',
      'character_quests.character_id',
      'character_resources.character_id',
      'character_sessions.character_id',
      'character_skill_master_log.character_id',
      'character_skill_points.character_id',
      'character_skill_spent.character_id',
      'character_skills.character_id',
      'character_stats.character_id',
      'characters.account_id',
      'characters_rolls.account_id',
      'characters_slot_grants.account_id',
      'chat_mutes.account_id',
      'chat_mutes.character_id',
      'chat_whisper_log.character_id',
      'chat_whisper_log.target_id',
      'crafting_progress.character_id',
      'crafting_requests.character_id',
      'dungeons_entries.character_id',
      'dungeons_rewards.character_id',
      'editor_assets.uploaded_by_id',
      'editor_leases.holder_id',
      'enhancement_log.character_id',
      'events_state_player.character_id',
      'events_state_self.character_id',
      'factions_members.character_id',
      'friends_blocks.character_id',
      'friends_blocks.other_id',
      'friends_extra.character_id',
      'friends_links.character_id',
      'friends_links.other_id',
      'friends_requests.character_id',
      'friends_requests.other_id',
      'guilds_applications.character_id',
      'guilds_log.character_id',
      'guilds_log.other_id',
      'guilds_members.character_id',
      'hints_seen.character_id',
      'inventory_bags.character_id',
      'inventory_items.account_id',
      'inventory_items.character_id',
      'inventory_level_gifts.character_id',
      'inventory_requests.character_id',
      'inventory_storage.account_id',
      'inventory_storage.character_id',
      'inventory_token_ledger.character_id',
      'inventory_tokens.character_id',
      'items_account_collected.account_id',
      'items_collected.character_id',
      'items_wardrobe.account_id',
      'items_wardrobe_worn.character_id',
      'loot_rates.character_id',
      'mail_log.character_id',
      'mail_messages.character_id',
      'mail_requests.character_id',
      'parties_defs.leader_character_id',
      'parties_log.character_id',
      'parties_log.other_id',
      'parties_members.character_id',
      'parties_notes.character_id',
      'pets_owned.character_id',
      'pvp_honor.character_id',
      'pvp_marks.character_id',
      'season_pass_claims.character_id',
      'season_pass_progress.character_id',
      'security_flags.account_id',
      'security_flags.character_id',
      'security_logins.account_id',
      'shops_buyback.character_id',
      'shops_player.character_id',
      'shops_requests.character_id',
      'site_creator_applications.account_id',
      'themes_player.character_id',
      'titles_earned.character_id',
      'titles_shown.character_id',
      'travel_trips.character_id',
      'wanted_bounties.character_id',
      'wanted_bounties.target_id',
    ]);
  });

  it('leaves nothing of the account and its characters after the window', async () => {
    const ana = await signUp(ts, 'ana@example.com');
    const bo = await signUp(ts, 'bo@example.com');
    // Ana is staff too: her email goes on content she edits and publishes, assets and leases.
    await ts.server.executeCommand('accounts.role', { email: 'ana@example.com', role: 'admin' });
    const edit = (type: string, key: string, row: unknown) =>
      post(ana, `/api/editor/content/${type}/${key}`, { row, revision: 0 }, 'PUT');
    expect(
      (await edit('characters.stat-def', 'str', { key: 'str', kind: 'base', ap_cost: 1 })).status,
    ).toBe(200);
    expect(
      (await edit('characters.resource-def', 'rage', { key: 'rage', max_stat: 'str' })).status,
    ).toBe(200);
    expect((await edit('classes.job', '0', { id: 0, tier: 0 })).status).toBe(200);
    expect(
      (
        await edit('skills.skill', '1', {
          id: 1,
          name: 'skill.slash',
          job: 0,
          max_level: 3,
          master_level: 1,
        })
      ).status,
    ).toBe(200);
    // A costume and a material for the collection list and the wardrobe (B6.1).
    const hat = { id: 1, kind: 'costume', look: [{ layer: 'hat', part: 'lpc.hat.x' }] };
    expect((await edit('items.item', '1', hat)).status).toBe(200);
    expect((await edit('items.item', '2', { id: 2, kind: 'material' })).status).toBe(200);
    expect((await edit('items.collection', 'hats', { key: 'hats', items: [1, 2] })).status).toBe(
      200,
    );
    // A bag tab for it (B6.2).
    expect((await edit('inventory.tab', 'misc', { key: 'misc', kinds: ['material'] })).status).toBe(
      200,
    );
    expect((await post(ana, '/api/editor/publish', { note: 'stats' })).status).toBe(200);
    const png = readFileSync(
      resolve(root, 'packages/client-web/public/assets/lpc-tiles/demo.png'),
    ).toString('base64');
    expect((await post(ana, '/api/editor/assets', { name: 'Tiles', data: png })).status).toBe(200);
    expect((await post(ana, '/api/editor/leases', { resource: 'map:1' })).status).toBe(200);

    const made = await post(ana, '/api/characters', { name: 'Anika' });
    const id = (made.body.character as { id: number }).id;
    const keep = (
      (await post(bo, '/api/characters', { name: 'Bodo' })).body.character as {
        id: number;
      }
    ).id;
    const accountId = await chars.service.accountOf(id);
    // Rows in every table the built modules fill.
    await post(ana, '/api/characters/roll', {});
    await chars.service.addSlots(accountId, 1, { actor: 'test' });
    await chars.service.rename(id, 'Vera', { actor: 'test' });
    await chars.gold.change(id, 10, 'test');
    await chars.fame.add(id, 1, 'test');
    await chars.fame.adjust(keep, id, 1);
    await chars.fame.adjust(id, keep, 1);
    await ts.server.db.query('UPDATE characters SET ap = 3 WHERE id = $1', [id]);
    await chars.stats.load(id);
    await chars.stats.allocate(id, 'str', 1);
    await chars.stats.setAutoAssign(id, { str: 1 }, 3);
    expect(chars.stats.spend(id, 'rage', 1)).toBe(true);
    await chars.stats.unload(id); // saves its stats and resources
    await skills.grant(id, 0, 3);
    await skills.learn(id, 1);
    await skills.raiseMasterLevel(id, 1, { to: 3, successPercent: 100, requiredSkillLevel: 1 });
    await skills.setHotbar(id, 0, { kind: 'skill', ref: 1 });
    // The character's collection list, the account's (another scope) and the wardrobe.
    await items.collection.collect(id, 'hats', 1);
    await items.collection.wearCostume(id, 1, true);
    await ts.server.settings.set('items', { collectionScope: 'account' });
    await items.collection.collect(id, 'hats', 2);
    await ts.server.settings.set('items', { collectionScope: 'character' });
    // Its bag, with a request id, and both kinds of storage (B6.2).
    await inventory.add(id, [{ item: 2, quantity: 3 }], { reason: 'test', request: 'privacy' });
    // The account's bank and the character's own storage (owner, 18 November).
    await ts.server.settings.set('inventory', { bank: { fee: 0 }, storage: { fee: 0 } });
    await inventory.storage.deposit(id, 'misc', 0, 1);
    await inventory.storage.deposit(id, 'misc', 1, 1, { box: 'storage' });
    await ts.server.settings.set('inventory', {});
    // A 2x EXP coupon for an hour (B5.7b).
    await loot.rates.set(id, 'exp', 2, 3_600_000);
    // A first-time hint it was shown (B9.0), and a milestone level's gift (B6.3).
    await ts.server.db.query('INSERT INTO hints_seen (character_id, hint_id) VALUES ($1, 1)', [id]);
    // Its own theme pick (B4.10).
    await ts.server.db.query(
      "INSERT INTO themes_player (character_id, theme, color_mode) VALUES ($1, 'ocean', 'light')",
      [id],
    );
    // Its own event switch and a chest it opened (B6.8).
    await ts.server.db.query(
      "INSERT INTO events_state_player (character_id, kind, id, value) VALUES ($1, 's', 1, 1)",
      [id],
    );
    await ts.server.db.query(
      "INSERT INTO events_state_self (character_id, event_id, letter) VALUES ($1, 1, 'A')",
      [id],
    );
    // Its side (B8.1).
    await ts.server.db.query(
      'INSERT INTO factions_members (character_id, faction_id) VALUES ($1, 1)',
      [id],
    );
    await ts.server.db.query(
      'INSERT INTO inventory_level_gifts (character_id, level, given) VALUES ($1, 10, true)',
      [id],
    );
    await ts.server.db.query(
      "INSERT INTO inventory_tokens (character_id, token, amount) VALUES ($1, 'honor', 5)",
      [id],
    );
    await ts.server.db.query(
      "INSERT INTO inventory_token_ledger (character_id, token, change, balance, reason) VALUES ($1, 'honor', 5, 5, 'test')",
      [id],
    );
    // A party it leads with another character, and what the log says of them (B7.5). It is
    // written behind the running server, so parties' purge must mend it in the tables alone.
    const [party] = await ts.server.db.query<{ id: number }>(
      'INSERT INTO parties_defs (leader_character_id) VALUES ($1) RETURNING id',
      [id],
    );
    await ts.server.db.query(
      `INSERT INTO parties_members (party_id, character_id, role) VALUES ($1, $2, 'leader'), ($1, $3, 'member')`,
      [party!.id, id, keep],
    );
    await ts.server.db.query(
      `INSERT INTO parties_log (party_id, kind, character_id, other_id)
       VALUES ($1, 'created', $2, NULL), ($1, 'joined', $3, $2)`,
      [party!.id, id, keep],
    );
    // A guild it masters with another character as a member, and two log lines naming both
    // (B7.7). Written behind the running server, so guilds' purge mends it in the tables alone.
    const [guild] = await ts.server.db.query<{ id: number }>(
      "INSERT INTO guilds_defs (game_id, name, slots) VALUES (1, 'Purge Hall', 10) RETURNING id",
    );
    await ts.server.db.query(
      'INSERT INTO guilds_members (character_id, guild_id, rank) VALUES ($1, $3, 1), ($2, $3, 5)',
      [id, keep, guild!.id],
    );
    await ts.server.db.query(
      "INSERT INTO guilds_applications (character_id, guild_id, note) VALUES ($1, $2, 'hi')",
      [id, guild!.id],
    );
    await ts.server.db.query(
      'INSERT INTO season_pass_progress (character_id, season_id, exp) VALUES ($1, 1, 10)',
      [id],
    );
    await ts.server.db.query(
      'INSERT INTO season_pass_claims (character_id, season_id, reward_id, count) VALUES ($1, 1, 1, 1)',
      [id],
    );
    await ts.server.db.query('INSERT INTO titles_earned (character_id, title_id) VALUES ($1, 1)', [
      id,
    ]);
    await ts.server.db.query('INSERT INTO titles_shown (character_id, title_id) VALUES ($1, 1)', [
      id,
    ]);
    await ts.server.db.query(
      `INSERT INTO guilds_log (guild_id, kind, character_id, other_id)
       VALUES ($1, 'founded', $2, NULL), ($1, 'joined', $3, $2)`,
      [guild!.id, id, keep],
    );
    // A pet it keeps (B7.9) and a trip it is on.
    await ts.server.db.query(
      "INSERT INTO pets_owned (character_id, species, rarity) VALUES ($1, 1, 'common')",
      [id],
    );
    await ts.server.db.query(
      'INSERT INTO travel_trips (character_id, route, arrive_at) VALUES ($1, 1, now())',
      [id],
    );
    // A note it would hear on its next login (taken out of a party while away).
    await ts.server.db.query(
      "INSERT INTO parties_notes (character_id, message_key) VALUES ($1, 'parties.notice.removed_away')",
      [id],
    );
    // A red name's hour still running (the owner's PvP rules of 16 November).
    await ts.server.db.query(
      'INSERT INTO pvp_marks (character_id, pink_until, red_left_ms) VALUES ($1, NULL, 60000)',
      [id],
    );
    // A creator application on the website: it goes with the account.
    await ts.server.db.query(
      "INSERT INTO site_creator_applications (account_id, name, about) VALUES ($1, 'Ana', 'I would build a fishing village with quests.')",
      [accountId],
    );
    // An auction listing, as seller and as buyer, and bought listing places (B7.10).
    await ts.server.db.query(
      `INSERT INTO auction_listings (character_id, item_id, quantity, stack, price, fee, ends_at, buyer_id)
       VALUES ($1, 1, 1, '{}', 10, 0, now(), $1)`,
      [id],
    );
    await ts.server.db.query('INSERT INTO auction_slots (character_id, extra) VALUES ($1, 2)', [
      id,
    ]);
    // The cash shop (B7.11): wallet, ledger, locker, a wish and a code use go with the account.
    await ts.server.db.query(
      'INSERT INTO cash_shop_wallets (account_id, paid, bonus) VALUES ($1, 10, 5)',
      [accountId],
    );
    await ts.server.db.query(
      "INSERT INTO cash_shop_ledger (account_id, character_id, kind, paid) VALUES ($1, $2, 'grant', 10)",
      [accountId, id],
    );
    await ts.server.db.query(
      `INSERT INTO cash_shop_locker (account_id, stack, source) VALUES ($1, '{"item":1}', 'buy')`,
      [accountId],
    );
    await ts.server.db.query('INSERT INTO cash_shop_wish (account_id, entry_id) VALUES ($1, 1)', [
      accountId,
    ]);
    await ts.server.db.query(
      "INSERT INTO cash_shop_codes (code, batch, uses_left) VALUES ('PRIVACY1', 't', 1)",
    );
    await ts.server.db.query(
      "INSERT INTO cash_shop_code_uses (code, account_id) VALUES ('PRIVACY1', $1)",
      [accountId],
    );
    await ts.server.db.query('INSERT INTO cash_shop_code_tries (account_id) VALUES ($1)', [
      accountId,
    ]);
    await ts.server.db.query(
      "INSERT INTO cash_shop_rolls (account_id, character_id, source, prize) VALUES ($1, $2, 1, '2')",
      [accountId, id],
    );
    // A bounty it posted, and one on it (B8.2c).
    await ts.server.db.query(
      'INSERT INTO wanted_bounties (character_id, target_id, gold, ends_at) VALUES ($1, $1, 10000, now())',
      [id],
    );
    // Honor won in PvP (B8.1b): it goes with the character too.
    await ts.server.db.query('INSERT INTO pvp_honor (character_id, honor) VALUES ($1, 30)', [id]);
    // A friend, a request each way, a block each way and bought places (B7.4).
    await ts.server.db.query(
      `INSERT INTO friends_links (character_id, other_id) VALUES ($1, $2), ($2, $1)`,
      [id, keep],
    );
    await ts.server.db.query(
      `INSERT INTO friends_requests (character_id, other_id) VALUES ($1, $2), ($2, $1)`,
      [id, keep],
    );
    await ts.server.db.query(
      `INSERT INTO friends_blocks (character_id, other_id) VALUES ($1, $2), ($2, $1)`,
      [id, keep],
    );
    await ts.server.db.query('INSERT INTO friends_extra (character_id, extra) VALUES ($1, 5)', [
      id,
    ]);
    // Whispers both ways, and a GM mute on the account (B7.3).
    await ts.server.db.query(
      `INSERT INTO chat_whisper_log (character_id, target_id, text)
       VALUES ($1, $2, 'hello'), ($2, $1, 'hi')`,
      [id, keep],
    );
    await ts.server.db.query(
      `INSERT INTO chat_mutes (account_id, character_id, until, muted_by)
       VALUES ($1, $2, now() + interval '1 hour', 'test')`,
      [accountId, id],
    );
    await ts.server.db.query(
      `INSERT INTO security_flags (kind, subject, account_id, character_id, address)
       VALUES ('test.flag', $1, $2, $3, '203.0.113.9')`,
      [`account:${accountId}`, accountId, id],
    );
    // Mail in its box with an item, the log of it and a request id; and a mail it sent (B6.4).
    const [mailed] = await ts.server.db.query<{ id: number }>(
      `INSERT INTO mail_messages (character_id, kind, sender_id, subject, gold)
       VALUES ($1, 'player', $2, 'Hello', 5), ($2, 'player', $1, 'Hi', 0) RETURNING id`,
      [id, keep],
    );
    await ts.server.db.query(
      `INSERT INTO mail_attachments (message_id, position, stack) VALUES ($1, 0, '{"item":2}')`,
      [mailed!.id],
    );
    await ts.server.db.query(
      `INSERT INTO mail_log (message_id, character_id, sender_id, event) VALUES ($1, $2, $3, 'sent')`,
      [mailed!.id, id, keep],
    );
    await ts.server.db.query("INSERT INTO mail_requests (character_id, request) VALUES ($1, 'r')", [
      id,
    ]);
    // A scroll attempt (B6.5).
    await ts.server.db.query(
      `INSERT INTO enhancement_log (character_id, request, instance_id, item_id, scroll_item,
         scroll_key, success, destroy, gain, outcome, level_before, level_after, slots_before,
         slots_after) VALUES ($1, 'r', 1, 2, 3, 'lesser', 100, 0, 1, 'success', 0, 1, 3, 2)`,
      [id],
    );
    // A quest going and one done (B7.1).
    await ts.server.db.query(
      `INSERT INTO character_quests (character_id, quest_id, status) VALUES ($1, 1, 'active'), ($1, 2, 'complete')`,
      [id],
    );
    // A dungeon run it entered and the chest it opened (B7.2).
    await ts.server.db.query(
      `WITH r AS (INSERT INTO dungeons_runs (dungeon_id, group_key) VALUES (1, 'x') RETURNING id),
            e AS (INSERT INTO dungeons_entries (run_id, character_id, dungeon_id) SELECT id, $1, 1 FROM r)
       INSERT INTO dungeons_rewards (run_id, character_id) SELECT id, $1 FROM r`,
      [id],
    );
    // Its profession levels and a crafting request id (B6.10).
    await ts.server.db.query(
      'INSERT INTO crafting_progress (character_id, profession_id, level) VALUES ($1, 1, 2)',
      [id],
    );
    await ts.server.db.query(
      "INSERT INTO crafting_requests (character_id, request) VALUES ($1, 'r')",
      [id],
    );
    // What it bought today, sold to buy back, and a purchase's request id (B6.7).
    await ts.server.db.query(
      `INSERT INTO shops_player (character_id, entry_id, bought, reset_at)
       VALUES ($1, 1, 1, now() + interval '1 day')`,
      [id],
    );
    await ts.server.db.query(
      `INSERT INTO shops_buyback (character_id, shop_id, item_id, quantity, price, stack, expires_at)
       VALUES ($1, 1, 2, 1, 5, '{}', now() + interval '1 hour')`,
      [id],
    );
    await ts.server.db.query(
      "INSERT INTO shops_requests (character_id, request) VALUES ($1, 'r')",
      [id],
    );
    // Ana links a sign-in provider (B3.1c) that knows her by another address, starts
    // linking it once more, then turns on an authenticator app and leaves a provider
    // sign-in waiting at its code. A log entry about her names that address too.
    const jar = new CookieJar();
    jar.set('mmorpg_session', ana.split('=')[1]!);
    const providerEmail = 'ana.games@example.com';
    fake.user = { sub: 'ana-at-provider', email: providerEmail, email_verified: true };
    const linking = await fetch(ts.server.url('/api/accounts/oauth/other/link'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: jar.header('/api/accounts/oauth/other/link'),
      },
      body: '{}',
    });
    jar.take(linking);
    const { url } = (await linking.json()) as { url: string };
    expect((await providerTrip(ts.server, 'other', jar, { url })).searchParams.get('linked')).toBe(
      'other',
    );
    expect((await post(ana, '/api/accounts/oauth/other/link', {})).status).toBe(200);
    const setup = await post(ana, '/api/accounts/totp/setup', {});
    const code = () => totp(base32Decode(String(setup.body.secret)), Date.now());
    expect((await post(ana, '/api/accounts/totp/enable', { code: code() })).status).toBe(200);
    // She trusts a browser with the code (B3.1e): that trust goes with the account too.
    const trusting = await fetch(ts.server.url('/api/accounts/login'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'ana@example.com',
        password: TEST_PASSWORD,
        totp: code(),
        trustDevice: true,
      }),
    });
    expect(trusting.status).toBe(200);
    const waiting = await providerTrip(ts.server, 'other', new CookieJar());
    expect(waiting.searchParams.get('step')).toBe('two-step');
    await probeCtx.audit.write({
      actor: `account:${accountId}`,
      action: 'seen',
      data: { email: providerEmail },
    });
    // Each table has something to purge. character_sessions holds characters in the world
    // only: deleting the account closes its connections, which takes them out first.
    expect(await present(accountId, id)).toEqual(
      (await identityColumns()).filter((c) => c !== 'character_sessions.character_id'),
    );
    const named = () => mentions('ana@example.com', ['Anika', 'Vera']);
    // (Only the address: no name is that long.)
    const byProvider = () => mentions(providerEmail, ['x'.repeat(40)]);
    expect(await byProvider()).toEqual([
      'accounts_identities.email',
      'accounts_oauth_pending.email',
      'core_audit_log.data',
    ]);
    expect(await named()).toEqual([
      'accounts_accounts.email',
      'character_old_names.name',
      'characters.name',
      'core_audit_log.data',
      'core_content_audit.author',
      'core_content_versions.author',
      'editor_assets.uploaded_by',
      'editor_leases.holder_name',
    ]);

    expect(
      (await post(ana, '/api/accounts/delete', { password: TEST_PASSWORD, totp: code() })).status,
    ).toBe(200);
    await ts.server.db.query(
      "UPDATE accounts_accounts SET deletion_requested_at = now() - interval '31 days' WHERE id = $1",
      [accountId],
    );
    expect(await ts.server.executeCommand('accounts.purge', {})).toEqual({
      ok: true,
      output: 'purged 1',
    });

    expect(await present(accountId, id)).toEqual([]);
    expect(await named()).toEqual([]);
    expect(await byProvider()).toEqual([]);
    // The other account and its character are untouched; Bodo, left alone, is in no party.
    expect(await chars.service.get(keep)).toMatchObject({ name: 'Bodo' });
    expect(
      await ts.server.db.query('SELECT 1 FROM parties_members WHERE character_id = $1', [keep]),
    ).toEqual([]);
    // Bodo is the master of the guild now, and no guilds row names Ana (B7.7).
    expect(
      await ts.server.db.query<{ rank: number }>(
        'SELECT rank FROM guilds_members WHERE character_id = $1',
        [keep],
      ),
    ).toEqual([{ rank: 1 }]);
    expect(
      await ts.server.db.query(
        `SELECT 1 FROM guilds_members WHERE character_id = $1
         UNION ALL SELECT 1 FROM guilds_log WHERE character_id = $1 OR other_id = $1`,
        [id],
      ),
    ).toEqual([]);
    // Nothing of Ana is left in the friends tables, in either column (B7.4).
    for (const table of ['friends_links', 'friends_requests', 'friends_blocks']) {
      expect(
        await ts.server.db.query(
          `SELECT 1 FROM ${table} WHERE character_id = $1 OR other_id = $1`,
          [id],
        ),
      ).toEqual([]);
    }
    expect(
      await ts.server.db.query(
        'SELECT 1 FROM dungeons_entries WHERE character_id = $1 UNION ALL SELECT 1 FROM dungeons_rewards WHERE character_id = $1',
        [id],
      ),
    ).toEqual([]);
    expect((await post(bo, '/api/accounts/ticket', {})).status).toBe(200);
  });
});
