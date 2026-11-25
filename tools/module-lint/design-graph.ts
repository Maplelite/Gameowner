import type { Layer } from '@mmorpg/sdk';

export interface DesignModule {
  layer: Layer;
  requires: string[];
  optional: string[];
}

/**
 * The full built-in module set: layers from design 2.9.2 and provides/requires from
 * 2.9.4 (v1.3), entered as written. The lint plans this graph to check the design
 * itself for upward edges and cycles (v1.3 2.9.6 acceptance).
 */
export const DESIGN_GRAPH: Record<string, DesignModule> = {
  // 1. Foundation
  'core-world': { layer: 'foundation', requires: [], optional: ['p2d'] },
  accounts: { layer: 'foundation', requires: [], optional: [] },
  characters: { layer: 'foundation', requires: ['accounts'], optional: [] },
  classes: { layer: 'foundation', requires: ['characters'], optional: [] },
  movement: { layer: 'foundation', requires: ['core-world'], optional: ['p2d'] },
  paperdoll: { layer: 'foundation', requires: ['characters'], optional: [] },
  p2d: { layer: 'foundation', requires: [], optional: [] },
  audio: { layer: 'foundation', requires: [], optional: [] },
  // 2. Gameplay
  combat: { layer: 'gameplay', requires: ['characters', 'movement'], optional: [] },
  skills: {
    layer: 'gameplay',
    requires: ['characters', 'combat'],
    optional: ['classes', 'inventory'],
  },
  'status-effects': { layer: 'gameplay', requires: ['characters'], optional: ['combat'] },
  targeting: { layer: 'gameplay', requires: ['characters', 'movement'], optional: [] },
  loot: { layer: 'gameplay', requires: ['items', 'inventory'], optional: ['mobs', 'pets'] },
  summons: { layer: 'gameplay', requires: ['combat', 'skills'], optional: ['mobs'] },
  mobs: {
    layer: 'gameplay',
    requires: ['core-world', 'movement', 'characters'],
    optional: ['combat', 'skills', 'loot'],
  },
  items: { layer: 'gameplay', requires: ['characters'], optional: ['paperdoll'] },
  inventory: { layer: 'gameplay', requires: ['items', 'characters'], optional: ['paperdoll'] },
  mail: { layer: 'gameplay', requires: ['characters', 'inventory'], optional: [] },
  enhancement: { layer: 'gameplay', requires: ['items', 'inventory'], optional: [] },
  crafting: { layer: 'gameplay', requires: ['items', 'inventory'], optional: ['npcs'] },
  npcs: {
    layer: 'gameplay',
    requires: ['core-world', 'paperdoll'],
    optional: ['events', 'quests'],
  },
  shops: { layer: 'gameplay', requires: ['items', 'inventory'], optional: [] },
  quests: {
    layer: 'gameplay',
    requires: ['characters'],
    optional: ['items', 'inventory', 'events'],
  },
  events: { layer: 'gameplay', requires: ['core-world', 'characters'], optional: [] },
  dungeons: {
    layer: 'gameplay',
    requires: ['core-world', 'characters'],
    optional: ['mobs', 'loot', 'quests'],
  },
  pets: { layer: 'gameplay', requires: ['characters', 'items'], optional: ['inventory', 'loot'] },
  factions: { layer: 'gameplay', requires: ['characters'], optional: [] },
  pvp: { layer: 'gameplay', requires: ['core-world', 'characters'], optional: ['factions'] },
  trade: { layer: 'gameplay', requires: ['inventory', 'characters'], optional: [] },
  // 3. Social
  chat: { layer: 'social', requires: ['characters'], optional: ['factions'] },
  friends: { layer: 'social', requires: ['characters'], optional: ['chat'] },
  parties: { layer: 'social', requires: ['characters'], optional: ['chat', 'loot'] },
  guilds: {
    layer: 'social',
    requires: ['characters'],
    optional: ['factions', 'inventory', 'chat'],
  },
  'guild-hall': { layer: 'social', requires: ['guilds', 'core-world'], optional: ['inventory'] },
  auction: { layer: 'social', requires: ['inventory', 'mail'], optional: [] },
  sieges: { layer: 'social', requires: ['guilds', 'pvp', 'core-world'], optional: [] },
  // 4. Meta
  fx: { layer: 'meta', requires: ['core-world'], optional: [] },
  calendar: { layer: 'meta', requires: ['core-world'], optional: [] },
  'live-events': { layer: 'meta', requires: [], optional: ['quests', 'mobs', 'calendar', 'mail'] },
  worldmap: {
    layer: 'meta',
    requires: [],
    optional: ['core-world', 'mobs', 'npcs', 'quests', 'parties', 'pvp', 'fx'],
  },
  // 2.9.4 lists editor and admin as optional on "all".
  editor: { layer: 'meta', requires: [], optional: ['*'] },
  admin: { layer: 'meta', requires: [], optional: ['*'] },
};

// Expand "all" to every other module, as written.
for (const id of ['editor', 'admin']) {
  DESIGN_GRAPH[id]!.optional = Object.keys(DESIGN_GRAPH).filter((m) => m !== id);
}

export interface Amendment {
  /** Issue id in docs/design/REVIEW.md. */
  issue: string;
  module: string;
  change: string;
  reason: string;
  apply(graph: Record<string, DesignModule>): void;
}

const without = (list: string[], ...drop: string[]) => list.filter((d) => !drop.includes(d));

/**
 * Corrections to 2.9.4 from the design review. Conflicts (D1 to D4) break the rules in
 * 2.9.2 and 2.9.5; D9 adds dependencies that the prose implies but the table omits.
 */
export const AMENDMENTS: Amendment[] = [
  {
    issue: 'D1',
    module: 'loot',
    change: 'drop the optional dependencies on mobs and pets',
    reason:
      'mobs and pets are optional on loot and loot on them: a cycle. mobs names the loot table (2.24.1) and pets call loot.pickup, so loot needs neither.',
    apply: (g) => {
      g.loot!.optional = without(g.loot!.optional, 'mobs', 'pets');
    },
  },
  {
    issue: 'D2',
    module: 'fx',
    change: 'make core-world optional',
    reason: 'fx is a meta module, and 2.9.2 says every meta dependency is optional.',
    apply: (g) => {
      g.fx = { ...g.fx!, requires: [], optional: ['core-world'] };
    },
  },
  {
    issue: 'D2',
    module: 'calendar',
    change: 'make core-world optional',
    reason: 'calendar is a meta module, and 2.9.2 says every meta dependency is optional.',
    apply: (g) => {
      g.calendar = { ...g.calendar!, requires: [], optional: ['core-world'] };
    },
  },
  {
    issue: 'D3',
    module: 'editor, admin',
    change: 'editor has no module dependencies; admin is optional on inventory only',
    reason:
      'Both "optional: all" makes each optional on the other: a cycle. Both work through kernel registries; admin reads the item ledger through inventory (2.20.3).',
    apply: (g) => {
      g.editor!.optional = [];
      g.admin!.optional = ['inventory'];
    },
  },
  {
    issue: 'D4',
    module: 'chat',
    change: 'drop the optional dependency on factions',
    reason:
      'Faction chat becomes a group channel over characters.groups, so factions never calls chat (that would be upward) and chat never needs factions.',
    apply: (g) => {
      g.chat!.optional = without(g.chat!.optional, 'factions');
    },
  },
  {
    issue: 'D9',
    module: 'quests, dungeons',
    change: 'quests gains optional mail; dungeons gains optional items, inventory and mail',
    reason: 'Rewards go to the bag and fall back to mail (2.22 acceptance, 2.23).',
    apply: (g) => {
      g.quests!.optional = [...g.quests!.optional, 'mail'];
      g.dungeons!.optional = [...g.dungeons!.optional, 'items', 'inventory', 'mail'];
    },
  },
  {
    issue: 'D28',
    module: 'sessions',
    change: 'add a foundation module that requires characters, core-world and movement',
    reason:
      'No module places a character on its map and applies the 2.26.2 session rules; characters cannot, as it requires only accounts.',
    apply: (g) => {
      g.sessions = {
        layer: 'foundation',
        requires: ['characters', 'core-world', 'movement'],
        optional: [],
      };
    },
  },
  {
    issue: 'D29',
    module: 'items',
    change: 'gain optional combat and classes',
    reason:
      "Weapon types are combat content with their own damage formulas; weapon items name one, and items checks the name at publish. combat learns the equipped type through characters' equipment.weapon, which items fills, so combat never depends on items. classes lists the weapon types each job can use; items checks them at equip and checks the jobs an item names at publish.",
    apply: (g) => {
      g.items = { ...g.items!, optional: [...g.items!.optional, 'combat', 'classes'] };
    },
  },
  {
    issue: 'D30',
    module: 'combat',
    change: 'also require core-world; gain optional classes',
    reason:
      "Hit detection reads maps and positions, which core-world owns (2.10.1), and the damage aliases primary and secondary resolve from the attacker's class (Review D16).",
    apply: (g) => {
      g.combat = {
        ...g.combat!,
        requires: [...g.combat!.requires, 'core-world'],
        optional: [...g.combat!.optional, 'classes'],
      };
    },
  },
  {
    issue: 'D31',
    module: 'status-effects',
    change: 'also require core-world; gain optional movement',
    reason:
      "Auras and party buffs apply within a radius of the holder, and positions are core-world's; slows and roots reach movement (move speed, held input).",
    apply: (g) => {
      g['status-effects'] = {
        ...g['status-effects']!,
        requires: [...g['status-effects']!.requires, 'core-world'],
        optional: [...g['status-effects']!.optional, 'movement'],
      };
    },
  },
  {
    issue: 'D32',
    module: 'skills',
    change: 'also require core-world',
    reason:
      "The cast pipeline needs the caster's map space (skill.cast.started and ended carry it) and position (a cast that does not allow moving is cancelled by a move; cast messages go to players nearby), which core-world owns.",
    apply: (g) => {
      g.skills = { ...g.skills!, requires: [...g.skills!.requires, 'core-world'] };
    },
  },
  {
    issue: 'D34',
    module: 'security',
    change: 'add a meta module with no dependencies',
    reason:
      'No module keeps the flags for bots and multi-accounting that 2.6 and B3.1b ask for (records staff review, never bans). It reads only kernel events and the standard account.signed-in event, so the gateway and every module can flag without depending on it; admin (B8.9) reads the flags through its commands and routes.',
    apply: (g) => {
      g.security = { layer: 'meta', requires: [], optional: [] };
    },
  },
  {
    issue: 'D37',
    module: 'targeting',
    change: 'also require combat and core-world',
    reason:
      "Validity needs life, stealth and size (combat), maps and positions (core-world), and auto-target searches as attacks do (combat's findTargets). combat and skills cannot depend on it (a cycle): combat owns an aim registry that targeting fills, so without targeting every attack goes along the facing.",
    apply: (g) => {
      g.targeting = {
        ...g.targeting!,
        requires: [...g.targeting!.requires, 'combat', 'core-world'],
      };
    },
  },
  {
    issue: 'D38',
    module: 'mobs',
    change: 'gain optional status-effects',
    reason:
      'Monsters have status immunities (2.24.1 mobs_resistances, 9.6), and only status-effects can make an entity ignore a status (setImmune). Stuns and roots still reach the AI through the condition status-effects.blocked, as they reach combat and movement (D31).',
    apply: (g) => {
      g.mobs = { ...g.mobs!, optional: [...g.mobs!.optional, 'status-effects'] };
    },
  },
  {
    issue: 'D39',
    module: 'summons',
    change:
      'also require characters, core-world and movement; optional status-effects instead of mobs',
    reason:
      "A summon inherits its owner's stats and fights for its owner's relations (characters), appears on its owner's map (core-world) and walks with movement's collision. A follower that falls behind is put next to its owner, so it needs no steering from mobs; status-effects only clears a summon's statuses as it ends.",
    apply: (g) => {
      g.summons = {
        ...g.summons!,
        requires: [...g.summons!.requires, 'characters', 'core-world', 'movement'],
        optional: ['status-effects'],
      };
    },
  },
  {
    issue: 'D41',
    module: 'loot',
    change: 'also require characters and core-world; gain optional summons',
    reason:
      "Kill rewards (B5.7b) give EXP and gold, which only characters' progress and gold helper change; ground items lie on maps and pickup checks the player's position (core-world). A living summon's damage counts for its owner (summons.ownerOf). mobs still names its table and calls loot, and pets and parties plug in, so loot needs none of them.",
    apply: (g) => {
      g.loot = {
        ...g.loot!,
        requires: [...g.loot!.requires, 'characters', 'core-world'],
        optional: [...g.loot!.optional, 'summons'],
      };
    },
  },
  {
    issue: 'D42',
    module: 'hints',
    change: 'add a gameplay module that requires core-world',
    reason:
      'No module shows a new player first-time hints (B9.0: the keys, once each, when first needed). hints keeps them as content and which ones each character saw; it hears the standard events (entering the world, a map, a level, a pickup, gear worn), so nothing depends on it, and it needs core-world only to check that a map hint names a map.',
    apply: (g) => {
      g.hints = { layer: 'gameplay', requires: ['core-world'], optional: [] };
    },
  },
  {
    issue: 'D43',
    module: 'demo-world',
    change:
      'add a gameplay content module that requires the modules whose content it writes and hints',
    reason:
      "The investor demo's world (B9.0) must come from a seed hook, so the deployed link starts with it (Server.seedIfEmpty). Its seed writes maps, monsters, spawners, the class, skills, statuses, items, drops, the starting kit and hints through those modules' content types, and gives new characters their starter skills through skills' API. Nothing depends on it.",
    apply: (g) => {
      g['demo-world'] = {
        layer: 'gameplay',
        requires: [
          'core-world',
          'characters',
          'classes',
          'combat',
          'status-effects',
          'skills',
          'mobs',
          'items',
          'inventory',
          'loot',
          'hints',
        ],
        optional: [],
      };
    },
  },
  {
    issue: 'D44',
    module: 'npcs, inventory',
    change:
      'npcs requires core-world and movement instead of paperdoll, and drops optional quests; inventory gains optional npcs',
    reason:
      "An NPC wanders with movement's collision and turns with its facing; its look is sprite text clients draw, so paperdoll is never asked. Modules that offer a service through NPCs register their role with npcs (inventory's storage keeper) and open their window on npc.interacted, and quests registers its markers, so npcs depends on none of them; npcs asking quests would close a cycle through inventory.",
    apply: (g) => {
      g.npcs = { ...g.npcs!, requires: ['core-world', 'movement'], optional: ['events'] };
      g.inventory = { ...g.inventory!, optional: [...g.inventory!.optional, 'npcs'] };
    },
  },
  {
    issue: 'D45',
    module: 'events',
    change: 'also require movement',
    reason:
      "A solid page blocks the players it is active for, and that differs per player (a door shut for one without its key), so movement asks events through a blocker it owns; the transfer command moves the player with movement's teleport and core-world's map change, as portals do. Items and other modules' commands stay kernel script commands and conditions (Review D10), so events depends on none of them: inventory reaches events through npcs, so a dependency on inventory would close a cycle.",
    apply: (g) => {
      g.events = { ...g.events!, requires: [...g.events!.requires, 'movement'] };
    },
  },
  {
    issue: 'D46',
    module: 'parties',
    change: 'also require core-world',
    reason:
      "Shared EXP, the loot rule and the gold split work among members on the same map, and the party window shows each member's map and body, so parties reads where a member stands (core-world's map spaces and positions). HP and level come from characters. chat and loot stay optional: parties registers its channel kind in characters' groups, its slash commands in chat's registry and its rules in loot's, so neither depends on parties.",
    apply: (g) => {
      g.parties = { ...g.parties!, requires: [...g.parties!.requires, 'core-world'] };
    },
  },
  {
    issue: 'D47',
    module: 'shops',
    change: 'also requires characters, and gains optional npcs',
    reason:
      "A purchase takes gold through characters' gold helper in the same transaction as the item, which 2.12.3 does not list; the shop role and the shopkeeper's reach come from npcs, which shops asks only when it is on (npcs depends on none of the modules that offer a role, D44).",
    apply: (g) => {
      g.shops = { ...g.shops!, requires: [...g.shops!.requires, 'characters'], optional: ['npcs'] };
    },
  },
  {
    issue: 'D48',
    module: 'mail, chat',
    change: 'mail also requires items and gains optional npcs; chat gains optional mail',
    reason:
      "A mail attachment is checked against its item definition (tradable, quest items) and shown with its name and picture, which 2.22 does not list, so mail also requires items. The mailbox role comes from npcs, which mail asks only when it is on (npcs depends on none of the modules that offer a role, D44). Player mail passes its subject and text through chat's word filter, but chat is above mail, so mail keeps a registry of text checks and chat adds its filter to it when both are on (chat gains optional mail; mail asks chat nothing).",
    apply: (g) => {
      g.mail = { ...g.mail!, requires: [...g.mail!.requires, 'items'], optional: ['npcs'] };
      g.chat = { ...g.chat!, optional: [...g.chat!.optional, 'mail'] };
    },
  },
  {
    issue: 'D49',
    module: 'quests, classes',
    change:
      'quests also requires core-world and gains optional mobs and npcs; classes gains the effect and command classes.set-job',
    reason:
      "A kill arrives as the standard event entity.killed with the entities that hurt the monster, and only core-world says which character an entity is, so quests requires core-world. Its publish checks look up monsters and NPCs (optional mobs and npcs, like events asks core-world's maps), and it registers the quests role and its markers with npcs when npcs is on (D44). Rewards that do not fit in the bag go by mail through inventory's overflow registry (D48), so quests does not name mail at all. A job change is an effect that classes registers (classes.set-job) and a reward lists by name, so quests does not depend on classes either.",
    apply: (g) => {
      g.quests = {
        ...g.quests!,
        requires: [...g.quests!.requires, 'core-world'],
        optional: [...g.quests!.optional, 'mobs', 'npcs'],
      };
    },
  },
  {
    issue: 'D50',
    module: 'opening',
    change:
      'add a gameplay content module that requires core-world and characters and optionally the modules whose content it writes',
    reason:
      "The real game (levels 1 to 40) must come from a seed hook, as the demo's does (D43), but it grows block by block and must keep seeding when a module is off. Its seed writes maps, the Beginner and every later job, stats, weapon types, grades, skills, items and monsters through those modules' content types, which it asks for only when they are loaded, so it requires just the two modules every game has. Nothing depends on it.",
    apply: (g) => {
      g.opening = {
        layer: 'gameplay',
        requires: ['core-world', 'characters'],
        optional: ['classes', 'combat', 'status-effects', 'skills', 'items', 'inventory'],
      };
    },
  },
  {
    issue: 'D51',
    module: 'opening',
    change: 'add npcs and shops as optional dependencies of the opening',
    reason:
      "Tidewick's people and shops (G3) are written through npcs' placements and shops' entries, which the seed asks for only when those modules are loaded, as it does for every module whose content it writes. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('npcs', 'shops');
    },
  },
  {
    issue: 'D52',
    module: 'opening',
    change: 'add mobs and loot as optional dependencies of the opening',
    reason:
      "The island fields (G4) write monsters and their spawners through mobs' content types and drop tables through loot's, which the seed asks for only when those modules are loaded, as it does for every module whose content it writes. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('mobs', 'loot');
    },
  },
  {
    issue: 'D53',
    module: 'opening',
    change: 'add events, quests and mail as optional dependencies of the opening',
    reason:
      "The island story (G5) writes its quests, event scripts, Kichi's placements and the postcard mail through quests', events' and mail's content types, which the seed asks for only when those modules are loaded, as it does for every module whose content it writes. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('events', 'quests', 'mail');
    },
  },
  {
    issue: 'D54',
    module: 'dungeons',
    change: 'optional mobs, items and inventory only (no loot, quests or mail)',
    reason:
      "The chest (2.23) is paid through inventory's add and its overflow registry, which mail fills (D48), so dungeons never names mail; items checks the chest's item ids at publish. A boss clears a run by the standard event entity.killed and monsters are counted through mobs, so loot is not needed. Party membership comes from characters' group registry (kind party), and conditions from the condition registry, so neither quests nor parties are named. Instance counters and counting monsters are kernel commands marked for scripts, so events is not named either.",
    apply: (g) => {
      g.dungeons = { ...g.dungeons!, optional: ['mobs', 'items', 'inventory'] };
    },
  },
  {
    issue: 'D55',
    module: 'factions',
    change: 'require core-world as well as characters',
    reason:
      "A side marks maps and portals and names its capital (B8.1), so factions adds rules to core-world's portal use and return point (its `addEntryRule` and `addReturnRule`) and reads its maps and portals at publish. core-world is a foundation module, so the edge points down.",
    apply: (g) => {
      g.factions!.requires.push('core-world');
    },
  },
  {
    issue: 'D56',
    module: 'parties',
    change: 'add factions as an optional dependency of parties and of mail',
    reason:
      'Parties and mail stay within a side (owner, faction-separation). parties and mail already take checks from other modules (`addInviteCheck`, `addSendCheck`), and factions is below both layers, so each asks factions at start and adds its check when it is loaded. factions names neither.',
    apply: (g) => {
      g.parties!.optional.push('factions');
      g.mail!.optional.push('factions');
    },
  },
  {
    issue: 'D57',
    module: 'opening',
    change: 'add factions as an optional dependency of the opening',
    reason:
      "The two sides, Aurenhold and Solmara (B8.1), are rows of factions' content type, which the seed writes only when that module is loaded, as it does for every module whose content it writes. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('factions');
    },
  },
  {
    issue: 'D58',
    module: 'opening',
    change: 'add dungeons as an optional dependency of the opening',
    reason:
      "The Orchard Heart and the level-10 trials (G6) are dungeon rows (instance maps with a boss, a time limit and an entry condition), which the seed writes through dungeons' content type when that module is loaded, as it does for every module whose content it writes. The trials' scripts use dungeons' kernel commands, which events runs without naming it. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('dungeons');
    },
  },
  {
    issue: 'D65',
    module: 'npcs, mobs',
    change: 'npcs gains optional combat and characters; mobs gains optional npcs',
    reason:
      "Town guards and escorts (B7.1b) are NPCs that fight and are fought. They join combat for HP, attacks and death and register a relation in characters' registry (a guard is an enemy of monsters and outlaws, an escort of monsters), so combat never names npcs. Aggressive monsters must look at them as they look at players, so mobs asks npcs for the guards and escorts on a map; npcs asking mobs would close a cycle through loot and inventory (D44), so the edge goes from mobs to npcs. Outlaws are a registry npcs owns that player killing fills, and sides are read through the condition factions.side, so npcs names neither pvp nor factions. A game without these modules keeps its NPCs peaceful.",
    apply: (g) => {
      g.npcs!.optional = [...g.npcs!.optional, 'combat', 'characters'];
      g.mobs!.optional = [...g.mobs!.optional, 'npcs'];
    },
  },
  {
    issue: 'D61',
    module: 'enhancement',
    change: 'also requires characters, and gains optional npcs',
    reason:
      "Scroll bonuses are stat modifiers that characters applies (the same modifier API equipped gear uses, with the item's instance id as the source), the module adds them as the character's stats load, and a scroll's stat is one of characters' stat definitions, flagged scrollable (2.17.1), which 2.9.4 does not list for enhancement. characters is a foundation module, so the edge points down. The scroll smith's role (an NPC in each town) comes from npcs, which enhancement asks only when it is on (npcs depends on none of the modules that offer a role, D44).",
    apply: (g) => {
      g.enhancement!.requires.push('characters');
      g.enhancement!.optional.push('npcs');
    },
  },
  {
    issue: 'D63',
    module: 'friends',
    change: 'add core-world as an optional dependency of friends',
    reason:
      "The friend list shows where a friend is by the map's name (2.14.3: online state and map), and only core-world knows the maps' names. friends reads the name from the map's content row when core-world is loaded and shows the map number alone when it is not. core-world is a foundation module, so the edge points down, and it names friends nothing.",
    apply: (g) => {
      g.friends!.optional.push('core-world');
    },
  },
  {
    issue: 'D76',
    module: 'players, parties',
    change:
      'add a social module players that requires characters and core-world and gains optional classes, inventory and paperdoll; parties gains optional players',
    reason:
      'Name tags and the player menu (B7.6b) need to know who is on a map, their level, and facts about them (in a party, in a guild) that only other modules know; a profile shows a job (classes), worn gear (inventory) and the look (paperdoll). players keeps no tables and names no module that adds a fact: parties registers its own (the edge points down to players, not up), and friends and guilds do the same when built.',
    apply: (g) => {
      g.players = {
        layer: 'social',
        requires: ['characters', 'core-world'],
        optional: ['classes', 'inventory', 'paperdoll'],
      };
      g.parties!.optional = [...g.parties!.optional, 'players'];
    },
  },
  {
    issue: 'D77',
    module: 'friends',
    change: 'add players as an optional dependency of friends',
    reason:
      "A friend may look at a friend's profile from another map (B7.6b). players decides who may ask and lets other modules add a way to be allowed; friends adds the check that two characters are friends. The edge points from friends to players, as parties' does (D76); players names friends nothing.",
    apply: (g) => {
      g.friends!.optional.push('players');
    },
  },
  {
    issue: 'D62',
    module: 'crafting',
    change: 'also require characters and core-world; npcs stays optional',
    reason:
      "A craft takes gold through characters' gold helper in the same transaction as the ingredients and the product, which 2.14 does not list. Gathering nodes stand on maps (the node placer, like an NPC's placement), and a gatherer's range and map are read from core-world's spaces and positions, so crafting requires core-world; both are below the gameplay layer. The crafter's role and its reach come from npcs, which crafting asks only when it is on (npcs depends on none of the modules that offer a role, D44).",
    apply: (g) => {
      g.crafting!.requires.push('characters', 'core-world');
    },
  },
  {
    issue: 'D73',
    module: 'themes',
    change: 'add a foundation module that requires nothing',
    reason:
      "Nothing in 2.9.4 holds the look of the game's windows (B4.10, the UI theme editor): fonts and the colours of windows, menus, buttons and bars, in a light and a dark version, in premade themes and the game's own. themes keeps the game's own themes and which theme the game uses as content, and serves them to the client; it reads no other module's tables and hears no events, so it requires nothing and anything may come before it.",
    apply: (g) => {
      g.themes = { layer: 'foundation', requires: [], optional: [] };
    },
  },
  {
    issue: 'D82',
    module: 'controls',
    change: 'add a foundation module with no dependencies',
    reason:
      "The game's default controller layout (B5.9g) is a setting a game maker changes in the editor (the controls group), and the browser client reads it as it starts to play. Nothing needs it on the server, so it has no content, tables or messages and requires nothing; the layout names actions by their ids, which only the client knows, so nothing on the server checks them.",
    apply: (g) => {
      g.controls = { layer: 'foundation', requires: [], optional: [] };
    },
  },
  {
    issue: 'D83',
    module: 'editor',
    change: 'gains optional accounts and themes',
    reason:
      "The manifests of the game and the editor (B9.3) carry the game's name (accounts' legal settings) and the UI theme's colours (themes) until the owner sets their own. Both are only read when present, so the editor still works without either; D3's cycle is not reopened because neither module depends on the editor.",
    apply: (g) => {
      g.editor!.optional = ['accounts', 'themes'];
    },
  },
  {
    issue: 'D84',
    module: 'guilds',
    change: 'gains optional players and classes',
    reason:
      "The guild line on name tags is a fact guilds adds to players (as parties and friends do, D76, D77), and the guild's roster shows each member's job, whose name only classes knows; neither of them names guilds, so no cycle.",
    apply: (g) => {
      g.guilds!.optional.push('players', 'classes');
    },
  },
  {
    issue: 'D85',
    module: 'players',
    change: 'gains optional pvp',
    reason:
      "A name's PvP colour (white, pink, red: the owner's rules of 16 November) is a fact on the name tag; pvp (gameplay) cannot ask players (social) without an upward edge, so players reads the colour from pvp, which names no social module.",
    apply: (g) => {
      g.players!.optional.push('pvp');
    },
  },
  {
    issue: 'D86',
    module: 'chat',
    change: 'gains optional pvp',
    reason:
      "pvp's word for one player (who defeated whom, honor gained or lost, the warning on entering PvP land: B8.2, B8.2b) is a system line in chat; pvp (gameplay) cannot ask chat (social) without an upward edge, so chat reads pvp's notices, as players reads its colours (D85).",
    apply: (g) => {
      g.chat!.optional.push('pvp');
    },
  },
  {
    issue: 'D87',
    module: 'crafting',
    change: 'gains optional loot',
    reason:
      "In the crafting design of 19 November monsters drop every raw material and no node grows one, so a recipe's material is reachable when a drop table gives it; crafting reads loot's tables at publish only when loot is loaded, and loot names no crafting.",
    apply: (g) => {
      g.crafting!.optional.push('loot');
    },
  },
  {
    issue: 'D88',
    module: 'opening',
    change: 'gains optional crafting',
    reason:
      "The game's professions, materials and recipes (the Project's crafting plans, imported 19 November) are rows of crafting's content types, which the seed writes only when that module is loaded, as it does for every module whose content it writes. Nothing depends on opening.",
    apply: (g) => {
      g.opening!.optional.push('crafting');
    },
  },
  {
    issue: 'D89',
    module: 'opening',
    change: 'moves to the social layer',
    reason:
      "The game's cash shop items, costume picks and shelf (owner, 20 November: the shop shown for the beta, buying off until payments) are rows of cash-shop's content types, which the seed writes only when that module is loaded. cash-shop is social, so the opening sits on the social layer: it is the game's content, above what it writes, and nothing but test probes depends on opening.",
    apply: (g) => {
      g.opening!.layer = 'social';
    },
  },
];

export function amendedGraph(): Record<string, DesignModule> {
  const g = structuredClone(DESIGN_GRAPH);
  for (const a of AMENDMENTS) a.apply(g);
  return g;
}
