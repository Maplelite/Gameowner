/**
 * Which repository files become documentation pages, which never do, and what the build
 * changes in a page before it is published (the privacy check). A new docs file stays off the
 * site until it is added to NAV.
 */

export interface NavPage {
  /** A repository path, or a path with `#heading-id` for a page made from one section. */
  source: string;
  slug: string;
  title: string;
  blurb: string;
}

export interface NavGroup {
  group: string;
  pages: NavPage[];
}

/**
 * Set this to `https://github.com/<owner>/<repo>/blob/<branch>` once the repository is public:
 * code paths in the docs then link to their files. Empty: they stay plain code text.
 */
export const SOURCE_BASE = '';

export const NAV: NavGroup[] = [
  {
    group: 'Start here',
    pages: [
      {
        source: 'README.md',
        slug: 'overview',
        title: 'What KichiCreator is',
        blurb:
          'The editor, the server and the browser client, how to host a game with KichiCreator Server, and the repository layout.',
      },
      {
        source: 'docs/server-app.md',
        slug: 'server-app',
        title: 'Run it on a Windows PC',
        blurb:
          'KichiCreator Server: one download with its own database, a control panel, backups and the Update button.',
      },
      {
        source: 'docs/host-on-pc.md',
        slug: 'host-on-pc',
        title: 'Host it from your computer with Docker',
        blurb: 'Docker Desktop plus a free Cloudflare tunnel gives your game a public HTTPS link.',
      },
      {
        source: 'docs/deploy.md',
        slug: 'deploy',
        title: 'Host it on a server',
        blurb:
          'One Docker image on Railway: the database, the variables, the first staff account and resets.',
      },
    ],
  },
  {
    group: 'Make a game in the editor',
    pages: [
      {
        source: 'docs/developer-quickstart.md#the-editor-m4',
        slug: 'editor-tour',
        title: 'Editor tour',
        blurb:
          'Every editor tab in order: content, maps, assets, sprites, stats, classes, audio, text, publish and settings.',
      },
      {
        source: 'packages/editor/README.md',
        slug: 'packages-editor',
        title: 'The editor app',
        blurb:
          'The map tree, map properties, and building a hunting ground and a class step by step.',
      },
      {
        source: 'modules/demo-world/README.md',
        slug: 'modules-demo-world',
        title: 'Example: the demo world',
        blurb:
          'A small game written as content rows: a town, a field and ruins with monsters, one class, gear and hints, all editable.',
      },
      {
        source: 'modules/opening/README.md',
        slug: 'modules-opening',
        title: 'Example: the test game',
        blurb:
          "The test game's content written part by part: the island, five jobs, quests, fields and how a part is added.",
      },
    ],
  },
  {
    group: 'Engine and modules',
    pages: [
      {
        source: 'modules/README.md',
        slug: 'modules',
        title: 'All modules',
        blurb: 'How modules load from modules.json, and the built-in set.',
      },
    ],
  },
  {
    group: 'Modules: world',
    pages: [
      {
        source: 'modules/core-world/README.md',
        slug: 'modules-core-world',
        title: 'core-world: maps and portals',
        blurb:
          'Maps with regions, portals, tilesets, objects, buildings and per-map atmosphere, run as spaces and instances.',
      },
      {
        source: 'modules/p2d/README.md',
        slug: 'modules-p2d',
        title: 'p2d: heights, cliffs and ramps',
        blurb: 'The Perspective 2D height rules the server and the renderer share to the pixel.',
      },
      {
        source: 'modules/movement/README.md',
        slug: 'modules-movement',
        title: 'movement',
        blurb:
          'Server-checked walking with collision, cliffs, ramps, a speed check and position history for lag compensation.',
      },
      {
        source: 'modules/npcs/README.md',
        slug: 'modules-npcs',
        title: 'npcs',
        blurb:
          'NPCs on maps: idle walks, talking with greeting and role buttons, markers, guards and escorts.',
      },
      {
        source: 'modules/events/README.md',
        slug: 'modules-events',
        title: 'events: no-code scripting',
        blurb:
          'RPG Maker MZ-style map events with pages, conditions, triggers, switches, variables and an interpreter with a tick budget.',
      },
      {
        source: 'modules/quests/README.md',
        slug: 'modules-quests',
        title: 'quests',
        blurb:
          'Quests as content: steps, prerequisites, rewards, repeat rules, progress from game events, markers and a guide arrow.',
      },
      {
        source: 'modules/dungeons/README.md',
        slug: 'modules-dungeons',
        title: 'dungeons',
        blurb:
          'Dungeon copies for a party or one player, with entry limits, a timer, reward chests and instance counters.',
      },
      {
        source: 'modules/audio/README.md',
        slug: 'modules-audio',
        title: 'audio',
        blurb:
          'Sound definitions, music playlists with crossfade, and play requests the client carries out.',
      },
      {
        source: 'modules/hints/README.md',
        slug: 'modules-hints',
        title: 'hints',
        blurb: 'Short tips a new player sees once each, the first time they are needed.',
      },
    ],
  },
  {
    group: 'Modules: characters',
    pages: [
      {
        source: 'modules/characters/README.md',
        slug: 'modules-characters',
        title: 'characters',
        blurb:
          'Slots, names, creation, delete and restore, the stat engine with AP, and services such as renames and the salon.',
      },
      {
        source: 'modules/classes/README.md',
        slug: 'modules-classes',
        title: 'classes: jobs and levels',
        blurb: 'Job tiers and advancement, level-up growth, AP gains and the EXP table.',
      },
      {
        source: 'modules/paperdoll/README.md',
        slug: 'modules-paperdoll',
        title: 'paperdoll: layered characters',
        blurb:
          'Sprite definitions for LPC paper-doll characters: layers, animations, draw order and monster parts.',
      },
    ],
  },
  {
    group: 'Modules: combat',
    pages: [
      {
        source: 'modules/combat/README.md',
        slug: 'modules-combat',
        title: 'combat',
        blurb:
          'Hit shapes, lag-compensated hits, weapon-type damage formulas, crits, damage rules, knockback, threat and death.',
      },
      {
        source: 'modules/skills/README.md',
        slug: 'modules-skills',
        title: 'skills',
        blurb:
          'Skill definitions, learning, skill points, master levels, the cast pipeline and skill kinds such as passives, dashes and channels.',
      },
      {
        source: 'modules/status-effects/README.md',
        slug: 'modules-status-effects',
        title: 'status-effects',
        blurb:
          'Buffs, debuffs, crowd control, damage and healing over time, auras and party buffs.',
      },
      {
        source: 'modules/targeting/README.md',
        slug: 'modules-targeting',
        title: 'targeting',
        blurb: "Tap-to-target, cycling, auto-target and the server's check of every target.",
      },
      {
        source: 'modules/mobs/README.md',
        slug: 'modules-mobs',
        title: 'mobs: monsters',
        blurb:
          'Monster definitions, an AI behaviour registry, spawners, sleeping maps, steering round walls and touch damage.',
      },
      {
        source: 'modules/summons/README.md',
        slug: 'modules-summons',
        title: 'summons',
        blurb:
          'Turrets, followers and decoys that fight for their owner, with lifespans, inherited stats and caps.',
      },
    ],
  },
  {
    group: 'Modules: items',
    pages: [
      {
        source: 'modules/items/README.md',
        slug: 'modules-items',
        title: 'items',
        blurb:
          'Item definitions, grades, rolled stats, weapon and ammo types, uses, set bonuses, the collection list and costumes.',
      },
      {
        source: 'modules/inventory/README.md',
        slug: 'modules-inventory',
        title: 'inventory',
        blurb:
          'Bags, gear slots and storage, item changes in one transaction with a ledger, equipping, ammo and item use.',
      },
      {
        source: 'modules/loot/README.md',
        slug: 'modules-loot',
        title: 'loot: drops and kill rewards',
        blurb:
          'Drop tables, items and gold on the ground, the pick-up key, EXP split by damage and drop rates.',
      },
      {
        source: 'modules/shops/README.md',
        slug: 'modules-shops',
        title: 'shops',
        blurb:
          'NPC shops with prices, currencies, stock, restocks, conditions, selling and buy-back.',
      },
      {
        source: 'modules/crafting/README.md',
        slug: 'modules-crafting',
        title: 'crafting',
        blurb: 'Professions, recipes, gathering nodes and breaking gear into parts.',
      },
      {
        source: 'modules/enhancement/README.md',
        slug: 'modules-enhancement',
        title: 'enhancement: scroll upgrades',
        blurb: 'Upgrading gear with scrolls; the odds stay on the server.',
      },
    ],
  },
  {
    group: 'Modules: social',
    pages: [
      {
        source: 'modules/chat/README.md',
        slug: 'modules-chat',
        title: 'chat',
        blurb:
          'Map, world, whisper and group channels, slash commands, rate limits, a word filter, mutes and speech bubbles.',
      },
      {
        source: 'modules/players/README.md',
        slug: 'modules-players',
        title: 'players',
        blurb:
          'Name tags under every player, the player menu with only the actions that apply, and profiles.',
      },
      {
        source: 'modules/themes/README.md',
        slug: 'modules-themes',
        title: 'themes',
        blurb:
          'The look of the game windows: premade themes in light and dark, edited in the editor.',
      },
      {
        source: 'modules/controls/README.md',
        slug: 'modules-controls',
        title: 'controls',
        blurb: 'The game default controller layout, set in the editor; players change their own.',
      },
      {
        source: 'modules/friends/README.md',
        slug: 'modules-friends',
        title: 'friends',
        blurb:
          'Friend lists with requests, groups and notes, the block list, and online state shown to friends only.',
      },
      {
        source: 'modules/parties/README.md',
        slug: 'modules-parties',
        title: 'parties',
        blurb:
          'Persistent parties with invites, shared EXP, loot rules, gold split and offline rules.',
      },
      {
        source: 'modules/factions/README.md',
        slug: 'modules-factions',
        title: 'factions: sides',
        blurb:
          'The sides a character belongs to, any number of them, read by PvP, parties and mail.',
      },
      {
        source: 'modules/guilds/README.md',
        slug: 'modules-guilds',
        title: 'guilds',
        blurb: 'Guilds founded and joined from chat, with a master, ranks, invites and a log.',
      },
      {
        source: 'modules/trade/README.md',
        slug: 'modules-trade',
        title: 'trade',
        blurb:
          'Face-to-face trade between two players, and the gold tax mail and the auction share.',
      },
      {
        source: 'modules/auction/README.md',
        slug: 'modules-auction',
        title: 'auction',
        blurb: 'The auction house: buyout listings at an auctioneer, with wide search filters.',
      },
      {
        source: 'modules/pvp/README.md',
        slug: 'modules-pvp',
        title: 'pvp: zones',
        blurb: 'Each map’s PvP rule and who may attack whom there, by side.',
      },
      {
        source: 'modules/wanted/README.md',
        slug: 'modules-wanted',
        title: 'wanted: bounties',
        blurb:
          'The wanted board: bounties on whoever killed you, paid to the one who defeats them.',
      },
      {
        source: 'modules/pets/README.md',
        slug: 'modules-pets',
        title: 'pets: pets',
        blurb: 'Eggs, a pet that follows, its stats, skills and loot, upgrades and turn-in.',
      },
      {
        source: 'modules/titles/README.md',
        slug: 'modules-titles',
        title: 'titles',
        blurb: 'Titles from the boards, achievements and rewards, one shown under the name.',
      },
      {
        source: 'modules/hot-time/README.md',
        slug: 'modules-hot-time',
        title: 'hot-time',
        blurb: 'Boosts on a weekly calendar that start and end by themselves.',
      },
      {
        source: 'modules/season-pass/README.md',
        slug: 'modules-season-pass',
        title: 'season-pass',
        blurb: 'A free pass each season: pass EXP, levels and points spent on rewards.',
      },
      {
        source: 'modules/mail/README.md',
        slug: 'modules-mail',
        title: 'mail',
        blurb:
          'One mailbox for player mail with gold and items, and system mail such as rewards and gifts.',
      },
    ],
  },
  {
    group: 'Modules: accounts',
    pages: [
      {
        source: 'modules/accounts/README.md',
        slug: 'modules-accounts',
        title: 'accounts',
        blurb:
          'Sign-up and login, email confirmation, password reset, two-step sign-in, a second password, Google and Discord sign-in, legal pages and deleting an account.',
      },
      {
        source: 'modules/security/README.md',
        slug: 'modules-security',
        title: 'security: flags for staff',
        blurb:
          'Flags for staff to review: floods, early casts, long sessions and accounts that share a device or network.',
      },
    ],
  },
  {
    group: 'Modules: server',
    pages: [
      {
        source: 'modules/sessions/README.md',
        slug: 'modules-sessions',
        title: 'sessions',
        blurb: 'Entering and leaving the world, one live session per character, and test plays.',
      },
      {
        source: 'modules/editor/README.md',
        slug: 'modules-editor',
        title: 'editor: the server side',
        blurb:
          'Roles, content routes, publish and rollback, bulk sheets, text, Play from here, moving a game between servers and the settings screen.',
      },
    ],
  },
  {
    group: 'Packages',
    pages: [
      {
        source: 'packages/client-web/README.md',
        slug: 'packages-client-web',
        title: 'client-web: the game in a browser',
        blurb:
          'Platform layers, the Three.js stage, the HUD and windows, settings, frame pacing, demos and touch controls.',
      },
      {
        source: 'packages/shared/README.md',
        slug: 'packages-shared',
        title: 'shared',
        blurb:
          'Code the server, the game and the editor all use: codecs, the map grid and the art rules.',
      },
      {
        source: 'packages/client-core/README.md',
        slug: 'packages-client-core',
        title: 'client-core',
        blurb: 'The headless client: the protocol client, key bindings, gamepads and touch rules.',
      },
      {
        source: 'packages/render-core/README.md',
        slug: 'packages-render-core',
        title: 'render-core: the renderer',
        blurb:
          'The P2D camera, tile meshes with walls and ramps, paper-doll baking, atmosphere effects and buildings.',
      },
      {
        source: 'packages/agent/README.md',
        slug: 'packages-agent',
        title: 'agent: many installs on one machine',
        blurb:
          'The host agent: an install each with its own folder, Postgres, port and account, and a game that sees none of the agent’s environment.',
      },
      {
        source: 'packages/server-app/README.md',
        slug: 'packages-server-app',
        title: 'server-app: inside the server app',
        blurb:
          'Embedded Postgres, the game process, the control panel, backups and the update swap.',
      },
      {
        source: 'packages/site/README.md',
        slug: 'packages-site',
        title: 'site: the game’s own website',
        blurb:
          'The website at the game’s address: the front page, news, sign-in and the account page, and the owner’s Server page.',
      },
      {
        source: 'packages/painter/README.md',
        slug: 'packages-painter',
        title: 'painter: KichiCreator Painter',
        blurb:
          'The pixel-art and animation editor in the browser, served at /painter/ and saving into the game.',
      },
      {
        source: 'packages/core/README.md',
        slug: 'packages-core',
        title: 'core: the kernel',
        blurb:
          'The HTTP and socket servers, the tick, the module loader, the database and the local admin door.',
      },
    ],
  },
  {
    group: 'Tools',
    pages: [
      {
        source: 'README.md#commands-developers',
        slug: 'commands',
        title: 'Commands',
        blurb: 'Every pnpm command: dev, tests, lint, database, the console and the deploy image.',
      },
      {
        source: 'docs/art/README.md',
        slug: 'art',
        title: 'Art pipeline (tools/lpc)',
        blurb:
          'Importing LPC characters, tiles and objects, crediting art packs, fonts, and monster and effect art.',
      },
      {
        source: 'docs/art/lpc-frame-data.md',
        slug: 'art-lpc-frame-data',
        title: 'LPC frame data',
        blurb: 'Where parts sit in an LPC frame, animation rows, big frames and draw order.',
      },
      {
        source: 'docs/art/packs.md',
        slug: 'art-packs',
        title: 'Art packs and credits',
        blurb: 'Every credited art pack with its artists and licences.',
      },
      {
        source: 'docs/design/README.md#amendments-made-during-implementation',
        slug: 'module-lint',
        title: 'Module lint: design amendments',
        blurb: 'The three changes pnpm lint:modules makes to the design’s module table, and why.',
      },
    ],
  },
  {
    group: 'Reference',
    pages: [
      {
        source: 'docs/architecture.md',
        slug: 'architecture',
        title: 'Architecture',
        blurb:
          'The kernel and packages, kernel services, the boot sequence, the database and the module rules.',
      },
      {
        source: 'docs/protocol.md',
        slug: 'protocol',
        title: 'Wire protocol',
        blurb:
          'The binary WebSocket protocol: frames, type ids, encodings, handshake, keepalive, disconnect reasons and rate limits.',
      },
      {
        source: 'docs/writing-a-module.md',
        slug: 'writing-a-module',
        title: 'Writing a module',
        blurb:
          'Package, definition, content types, settings and secrets, events and client messages, with rules of thumb.',
      },
      {
        source: 'docs/design/visual-reference.md',
        slug: 'design-visual-reference',
        title: 'The look: rendering and atmosphere',
        blurb:
          'How the target look maps to engine features: P2D camera, walls, buildings, fog, light, particles, shadows and frame rate.',
      },
    ],
  },
];

/**
 * Sections left out of a page, by the start of their heading's text. A dropped section takes
 * its subsections with it, and links to its headings become plain text.
 */
export const DROP_SECTIONS: Record<string, string[]> = {
  // The overview is README.md without these; two of them are pages of their own.
  'README.md': ['Status', 'Commands', 'Documentation'],
  // Packs downloaded with the licence checks skipped: not cleared to publish.
  'docs/art/README.md': ['Monster downloads'],
  // Images pasted with no source, not credited yet.
  'docs/art/packs.md': ['Waiting for review'],
};

/**
 * Text changed before a page is rendered: the privacy check's rewrites, and links to internal
 * files that are dropped. `find` matches with any run of white space standing for any other,
 * so a rewrapped paragraph still matches. A `find` that matches nothing stops the build, so a
 * changed source is looked at again rather than published as it is.
 */
export const EDITS: Record<string, { find: string; replace: string }[]> = {
  'README.md': [
    {
      find: 'The design lives in [docs/design/design.md](docs/design/design.md) (v1.4, the single source of truth). Two rules run through it: all game data lives in SQL, and a creator never needs code.',
      replace:
        'Two rules run through the design: all game data lives in SQL, and a creator never needs code.',
    },
  ],
  'docs/host-on-pc.md': [
    {
      find: 'a public HTTPS link that investors can open in a PC browser.',
      replace: 'a public HTTPS link that players can open in a PC browser.',
    },
    {
      find: 'and play. Send that link to the investors. The editor is',
      replace: 'and play. The editor is',
    },
    // The working branch's name is a session's name: the steps use the default branch instead.
    {
      find: 'open `maplelite/mmorpgmaker`, switch the branch to `claude/new-session-wqq51f`, click **Code**, then **Download ZIP**, and unzip it. (With git: `git clone -b claude/new-session-wqq51f https://github.com/maplelite/mmorpgmaker`.)',
      replace:
        'open `maplelite/mmorpgmaker`, click **Code**, then **Download ZIP**, and unzip it. (With git: `git clone https://github.com/maplelite/mmorpgmaker`.) The repository is private for now, so this step needs access to it.',
    },
  ],
  'docs/deploy.md': [
    { find: 'old investor demo instead', replace: 'demo world instead' },
    { find: '`demo` (the investor demo)', replace: '`demo` (the demo world)' },
    {
      find: 'is `claude/new-session-wqq51f`.',
      replace: "is the repository's default branch.",
    },
    {
      find: 'Each push to `claude/new-session-wqq51f` builds',
      replace: "Each push to the repository's default branch builds",
    },
  ],
  'docs/server-app.md': [
    {
      find: 'come with the hosting service (H5f in the plan).',
      replace: 'are planned.',
    },
    { find: "Customers' apps read the releases", replace: 'Apps read the releases' },
    {
      find: 'Until signed releases exist (H5f in the plan), the',
      replace: 'Until signed releases exist, the',
    },
  ],
  'modules/accounts/README.md': [
    {
      find: "Claude drafted the text with no legal review (owner, privacy-terms-authorship); it says what the engine does, and its retention numbers are the design's defaults for the operator to review against local law (design 2.26.7). The Play data-safety answers that match it are in [docs/legal/play-data-safety.md](../../docs/legal/play-data-safety.md).",
      replace:
        "It says what the engine does, and its retention numbers are the design's defaults for the operator to review against local law.",
    },
    {
      find: "`operatorName` (the owner's own legal name, owner legal-entity)",
      replace: "`operatorName` (the operator's legal name)",
    },
  ],
  'modules/mail/README.md': [
    {
      find: 'Mail is player data (`docs/legal/play-data-safety.md`):',
      replace: 'Mail is player data:',
    },
  ],
  'modules/README.md': [{ find: 'The investor demo (B9.0)', replace: 'The demo (B9.0)' }],
  'modules/demo-world/README.md': [
    { find: "The investor demo's world (B9.0)", replace: 'A demo world (B9.0)' },
  ],
  'modules/opening/README.md': [
    {
      find: '(levels 1 to 40; docs/game/opening.md, jobs.md and weapons-and-stats.md):',
      replace: '(levels 1 to 40):',
    },
    {
      find: 'For the show there are test characters (below) and `docs/demo-script.md`.',
      replace: '',
    },
  ],
  'packages/client-web/README.md': [
    {
      find: "**Checking on a phone** (the owner's Galaxy S25 Ultra):",
      replace: '**Checking on a phone:**',
    },
  ],
  'packages/server-app/README.md': [
    {
      find: 'Decisions (D71) where the hub design (docs/design/hub.md 4.5, H5f) is silent or different:',
      replace: 'Decisions (D71):',
    },
    {
      find: 'Matches "the previous images stay until the next update" (4.5).',
      replace: 'The previous version stays until the next update.',
    },
    {
      find: 'Decisions (D80) where the hub design (docs/design/hub.md, 2.3 and the game panel) is unclear:',
      replace: 'Decisions (D80):',
    },
  ],
  'docs/art/README.md': [
    {
      find: 'You can also send the archive in chat, as the owner did with five packs on 2026-10-29.',
      replace: '',
    },
    {
      find: "The owner's upload also held the LPC Tile Atlas zip, identical to the fetched one.",
      replace: '',
    },
    {
      find: 'OpenGameArt: 390 entries, listed by type in [lpc-sources.md](lpc-sources.md).',
      replace: 'OpenGameArt: 390 entries.',
    },
  ],
};

/**
 * Files that never become pages, and why. A link to one becomes plain text, and the site test
 * checks that no page names one or quotes it. `*` matches within one folder; a path ending in
 * `/` covers the whole folder.
 */
export const EXCLUDED: { path: string; why: string }[] = [
  { path: 'docs/PLAN.md', why: 'Internal build plan: block status, owner quotes, hosting plans.' },
  { path: 'docs/HANDOVER.md', why: 'Internal notes for the next session.' },
  { path: 'docs/admin-handover.md', why: 'Internal admin handover.' },
  { path: 'docs/admin/', why: 'Internal brief for worker sessions.' },
  { path: 'docs/conversation-log.md', why: "The owner's own messages, with private plans." },
  { path: 'docs/owner-answers.md', why: "The owner's private answers to the questionnaire." },
  { path: 'docs/questions.md', why: 'Open questions for the owner.' },
  { path: 'docs/usage.md', why: "The account's usage estimate; internal." },
  { path: 'docs/wip/', why: 'Saved work-in-progress patches; internal.' },
  { path: 'docs/research/', why: 'Research notes for the plan, not engine documentation.' },
  { path: 'docs/legal/', why: 'Unreviewed legal drafts.' },
  { path: 'docs/game/', why: "The test game's design, not the engine." },
  {
    path: 'docs/editor/reference/',
    why: "The owner's reference pictures for the editor's layout; internal.",
  },
  { path: 'docs/design/*.pdf', why: 'Source design PDFs; internal.' },
  { path: 'docs/design/v1.4/', why: "The internal design document with the owner's decisions." },
  { path: 'docs/design/design.md', why: 'Index of the internal design document.' },
  { path: 'docs/design/REVIEW.md', why: 'Internal design and code review.' },
  { path: 'docs/design/hub.md', why: 'Internal design of the hosting hub.' },
  { path: 'docs/design/hub-plans.md', why: "Internal plans and prices, for the owner's approval." },
  { path: 'packages/signer/README.md', why: "Internal: the hosting hub's key-holding signer." },
  {
    path: 'docs/design/README.md',
    why: "Indexes the excluded design files; only its 'Amendments made during implementation' section is a page.",
  },
  { path: 'CLAUDE.md', why: 'Session rules.' },
  { path: 'docs/content-creator.md', why: 'Guide for the content creator session; internal.' },
  { path: 'docs/engine-gaps.md', why: 'Internal gap review for the plan.' },
  { path: 'docs/demo-script.md', why: 'A private demo script.' },
  { path: 'docs/art/monster-packs.md', why: 'Packs whose licences were not checked.' },
  { path: 'docs/art/monster-sources.md', why: 'A search list with unchecked licences.' },
  { path: 'docs/art/lpc-sources.md', why: 'A raw research list of OpenGameArt entries.' },
  { path: 'packages/licence/README.md', why: 'An unreleased library, not used by game makers.' },
  { path: 'packages/auth-kit/README.md', why: 'Internal sign-in code shared with the hub.' },
  { path: 'assets/', why: "Art packs' own files, not engine docs." },
  {
    path: 'packages/client-web/public/assets/*/CREDITS.md',
    why: 'Credit files that ship with the art; art-packs covers credits.',
  },
  { path: 'tools/*/README.md', why: 'None exist; the tools pages cover the tools.' },
];

/**
 * Words in a file name or path that mark an excluded file when a page mentions it in plain text
 * (the site test looks for these in every page's text and links).
 */
export const EXCLUDED_MENTIONS: RegExp[] = [
  /\bdocs\/(?:PLAN|HANDOVER|admin-handover|conversation-log|owner-answers|questions|usage|content-creator|engine-gaps|demo-script)\.md\b/,
  /\bdocs\/(?:admin|wip|research|legal|game)\//,
  /\bdocs\/design\/(?:design|REVIEW|hub)\.md\b/,
  /\bdocs\/design\/v1\.4\b/,
  /\b(?:conversation-log|owner-answers|admin-handover|demo-script|monster-packs|monster-sources|lpc-sources|engine-gaps)\.md\b/,
  /\bPLAN\.md\b/,
  /\bHANDOVER\.md\b/,
  /\bREVIEW\.md\b/,
  /\bhub\.md\b/,
  /\bCLAUDE\.md\b/,
  /\.pdf\b/,
  /\bpackages\/licence\b/,
  /\bpackages\/auth-kit\b/,
];

/** Repository images shown on a page where a doc links to them, with their copy in shots/. */
export const IMAGES: Record<string, { file: string; alt: string }> = {
  'docs/art/atmosphere.png': {
    file: 'atmosphere.jpg',
    alt: 'The garden demo map with fog, light shafts, glowing lamps, shadows and drifting leaves',
  },
  'docs/art/buildings.png': {
    file: 'buildings.jpg',
    alt: 'A town with sloped roofs, walls, doors and windows',
  },
};

export function isExcluded(path: string): boolean {
  return EXCLUDED.some(({ path: rule }) => {
    if (rule.endsWith('/')) return path.startsWith(rule);
    if (rule.includes('*')) {
      const pattern = rule
        .split('*')
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*');
      return new RegExp(`^${pattern}$`).test(path);
    }
    return path === rule;
  });
}

export const ALL_PAGES: (NavPage & { group: string })[] = NAV.flatMap(({ group, pages }) =>
  pages.map((page) => ({ ...page, group })),
);
