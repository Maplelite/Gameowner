# Writing a module

A module is a package in `modules/` (built in) or `/modules` (third party). Both load the
same way and use only `@mmorpg/sdk`.

## Package

```json
{
  "name": "@mmorpg/module-weather-plus",
  "private": true,
  "type": "module",
  "mmorpg": { "entry": "./src/index.ts" },
  "dependencies": { "@mmorpg/sdk": "workspace:*" }
}
```

The entry file default-exports the definition. Enable the module by adding its id to
`modules.json`.

## Definition

```ts
import { contentTableSql, defineContentType, defineModule, z } from '@mmorpg/sdk';

const storms = defineContentType({
  id: 'weather-plus.storm',
  table: 'weather_plus_storms',
  key: 'id',
  schema: z.object({ id: z.number().int(), name: z.string(), power: z.number() }),
  schemaVersion: 1,
});

export default defineModule({
  manifest: {
    id: 'weather-plus',
    version: '0.1.0',
    layer: 'gameplay',
    requires: {},
    optional: { 'core-world': '^1.0.0' },
    tables: ['weather_plus_storms'],
  },
  register(ctx) {
    ctx.db.registerMigrations([
      {
        id: '0001_storms',
        sql: contentTableSql(
          'weather_plus_storms',
          'id integer NOT NULL, name text NOT NULL, power real NOT NULL',
          'id',
        ),
      },
    ]);
    ctx.content.register(storms);
    ctx.conditions.register({
      name: 'weather-plus.stormy',
      params: z.object({}),
      check: () => true,
    });
    ctx.expressions.registerFunction({
      name: 'weather_plus.gust',
      params: ['number'],
      returns: 'number',
      impl: ([x]) => (x as number) * 2,
    });
    ctx.commands.register({
      name: 'weather-plus.strike',
      description: 'Strike lightning',
      permission: 'gm.weather',
      params: z.object({ power: z.number() }),
      run: (p) => `struck with ${p.power}`,
    });
  },
  start(ctx) {
    // An optional dependency may be disabled: degrade, never fail (design 2.9.5).
    if (!ctx.modules.has('core-world'))
      ctx.log.warn('core-world is disabled; storms have no maps to affect');
  },
});
```

A content field holding a formula uses `formula(context)` from the SDK, for example
`formula: formula('characters.stat').default('')`, so the editor checks it as it is typed and
completes names from the context. A context function with a `key` parameter can offer
`suggestKeys` for that completion.

A content field holding player-visible text holds its string key, made with `textKey()` from
the SDK, for example `name: textKey().default('')`. The editor's Text panel lists the keys
content names with their text per locale, and publish checks each has default-locale text.
Text a module shows itself is registered with `ctx.strings.register` under its own namespace.

A content field that names a row of another type (or its own) by key is marked with
`ref(type, schema)` from the SDK, for example
`map: ref('core-world.map', z.number().int().positive())` or
`tracks: z.array(ref('audio.def', z.string())).default([])`. The editor's "where is this used"
finds every row that names a given row through these marks (B4.2b). Put checks such as
`.int()` inside the call and `.default()`, `.nullable()` or `.optional()` after it. A
formula key function whose keys name rows says which type with `keyType`, for example
`{ name: 'stat', params: ['key'], returns: 'number', keyType: 'characters.stat-def' }`, so
the formulas that use a row are found too. A check
added with `ctx.content.addValidator` can name the row's type as the third argument of
`error` and `warning` (`v.error(message, key, 'skills.skill')`), so the editor shows the
problem with that row when a spreadsheet is checked.

Content that holds a condition (a requirement, a playlist that plays only at night) uses
`conditionNodeSchema` from the SDK for the field and checks the names at publish with
`ctx.conditions.validate(node)` in a validator, so an unknown condition fails the publish.

## Settings and secrets (B4.2c)

A module's settings are one zod object, stored per game and edited in the editor's settings
screen, whose form is generated from the schema. Every field needs a default (a new game
has nothing saved), and `.describe()` gives the hint the form shows.

```ts
import { secret, z } from '@mmorpg/sdk';

const settingsSchema = z.object({
  stormMinutes: z.number().positive().default(10).describe('How long a storm lasts.'),
  checkSeconds: z.number().positive().default(30).describe('How often storms are rolled.'),
  radar: z
    .object({
      clientId: z.string().default('').describe('From the radar service.'),
      clientSecret: secret('From the radar service. Stored encrypted.').optional(),
    })
    .default({}),
});

// In register: list the settings in the screen; name the fields read only at start.
ctx.settings.register(settingsSchema, { restart: ['checkSeconds'] });

// In start: read them, and again whenever they are saved.
const load = async () => {
  runtime.settings = await ctx.settings.get(settingsSchema);
};
await load();
ctx.settings.watch(load);
ctx.jobs.every('roll', runtime.settings.checkSeconds * 1000, roll);

// On the server only, when calling the service:
const key = await ctx.secrets.get('radar.clientSecret');
```

- **Read per use, or watch.** A module that reads `ctx.settings.get` each time sees a saved
  change at once. One that keeps settings in memory calls `ctx.settings.watch(load)`: the
  kernel runs it before the save answers (event `core.settings.changed`), and once a minute
  for changes made by another process.
- **Restart fields.** A value used once at start, such as a job's interval, is listed in
  `restart` by its dotted path (`'checkSeconds'`, or `'jobs.interval'` inside an object);
  the screen marks it "applies after a restart".
- **Checks.** The schema is the first check. Formula fields (`formula(context)`) are
  compiled before a save; an empty one is refused unless the field's default is empty
  (then empty means none). `check(value)` in the second argument adds the module's own,
  returning `{ path, message }` problems.
- **Objects and unset fields.** Only what differs from the defaults is stored, field by
  field, and `ctx.settings.get` lays it over the defaults, so an object default with
  required fields inside still reads after one of them is saved. An optional field cleared
  in the screen is stored as null and reads as unset.
- **Secrets.** A field made with `secret()` is never in the settings object or the
  settings row. It is entered, replaced or cleared in the screen, stored encrypted with the
  server's `SECRETS_KEY`, and read with `ctx.secrets.get('<path>')`, which only gives a
  module its own. Secrets sit in objects, not in lists or records. Never log, return or
  audit a secret's value. A secret that is sent somewhere the settings name (a token URL, a
  mail server) is bound to those fields with `boundSecrets: { 'radar.clientSecret':
['radar.url'] }`: changing one clears the secret, so whoever changes it cannot have the
  secret sent to a server of theirs.
- **Notes.** `notes(value)` in the second argument gives read-only lines under fields, by
  dotted path, worked out from the value in effect, such as
  `{ radar: { text: 'Callback address for the radar console:', value: url } }`. The screen
  offers to copy `value` (accounts shows each sign-in provider's redirect address).
- **The screen itself.** Only a meta-layer module whose manifest says `configAdmin: true`
  (the editor) gets a working `ctx.config`; each change it makes is audited with the account
  it names and the module (`via`). The ids `core` and `server` are the kernel's own.

## Events

Two kinds of events exist:

- **Standard events** (`standardEvents` in the SDK): the shared vocabulary such as
  `entity.killed`, `character.leveled`, `item.equipped` and `npc.interacted`. Any module may
  emit or listen to them without depending on another module, so quests can count kills
  without depending on combat.
- **Module events**: anything else. Define them in your module and export them; other
  modules that listen must declare your module as a dependency.

```ts
import { standardEvents } from '@mmorpg/sdk';

ctx.events.on(standardEvents.entityKilled, (e) => {
  if (e.mobId !== undefined) countKill(e.killer, e.mobId);
});
```

**Keeping player data? Drop it on the purge events** (B3.2b, design 2.26.7). A module with a
table that names an account or a character listens to `account.purged` or
`character.purged` and returns the promise of its delete. Those are sent with
`emitAndWait`: the sender waits for every handler and keeps the account or character to try
again when one fails, so the handler must be safe to run twice. Keep names and emails out
of other text, or clear them there too; `tests/integration/privacy.test.ts` lists every
such table and scans every text column after a purge.

```ts
ctx.events.on(standardEvents.characterPurged, async ({ characterId }) => {
  await ctx.db.query('DELETE FROM pets_owned WHERE character_id = $1', [characterId]);
});
```

## Messages from clients (B3.1b)

A modified client can send anything a message allows, as fast as the gateway lets it. For
every message whose direction is `client` or `both`:

- **Give it its own `rateLimit`**, sized for an honest client plus lag bursts.
  `tests/integration/security-audit.test.ts` lists every built-in client message and fails
  when one has none; add yours there. An HTTP route that writes and that a player can
  reach (public, or signed in with no staff permission) needs a `rateLimit` too.
- **Decide everything on the server.** Take the client's wish (a skill id, a facing, a slot),
  never its result: check ownership, range, cooldowns, costs and status on server time, and
  build shapes and targets from server positions (design 2.9.3).
- **Pace actions, not only messages.** For "at most N per T" per character or account (a
  trade request, a mail, an upload), use the SDK's `Limiter`:

```ts
import { Limiter } from '@mmorpg/sdk';

const requests = new Limiter({ perSecond: 1 / 3, burst: 1 }); // one each 3 seconds
ctx.protocol.on(tradeRequest, (conn, m) => {
  const id = conn.session.characterId;
  if (id === null || !requests.take(id)) return conn.send(tradeRefused, { reason: 'wait' });
  // ...
});
ctx.jobs.every('limiter-sweep', 60_000, () => requests.sweep());
```

- **Report what you find.** `conn.reportViolation(what)` for what an honest client never
  sends (it counts towards the disconnect); `conn.flag(kind, detail)` for a suspicion that
  lag can cause too (it only records it for staff). Never kick, mute or ban by yourself.

## Rules of thumb

- Register in `register`, act in `start`. `register` runs for every module, in dependency
  order, before any `start`.
- Prefer events to API calls when you do not need a return value (design 2.9.5).
- An optional dependency may be missing: `ctx.modules.api(id)` returns `undefined`, and
  the module must still boot.
- Formula names cannot contain `-`: use `weather_plus.` for a module named `weather-plus`.
- Committed migrations are immutable. The kernel refuses one whose SQL changed.
- Content schemas are versioned. To add a field, add a nullable column in a new SQL
  migration, raise `schemaVersion`, and give a migration function that fills the field for
  older rows. Stored versions are never rewritten.
- Implement `serialize` and `restore` to keep runtime state across hot reloads. Raise
  `stateVersion` when the shape changes, or set `requiresRestart`.
