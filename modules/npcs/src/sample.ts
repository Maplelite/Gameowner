/**
 * The first characters a new game has standing on its starter map, drawn from the character
 * rig (so they need no other art) and saying a line over their heads now and then, as
 * MapleStory's townspeople do. A game adds its own; these are here so a new game has someone
 * to meet, a shop to buy from and a first quest to take, and the chat balloon has something
 * to show.
 */

/** A townsman's look, as the rig's parts name it (what a player wears, worn by an NPC). */
const TOWNSMAN =
  'body=heroes.body.Elf head=heroes.head.Elf hair_front=heroes.hair_front.Hair7 torso=heroes.torso.NinjaTunic';

/** A trader's look: plain clothes and a bandana. */
const TRADER =
  'body=heroes.body.Human head=heroes.head.Human hair_front=heroes.hair_front.Hair1 torso=heroes.torso.NinjaTunic hat=heroes.hat.BanditBandana';

/** A warden's look: the armour the orcs wear, with a hood. */
const WARDEN =
  'body=heroes.body.Human head=heroes.head.Human torso=heroes.torso.BlueKnight hands=heroes.hands.BlueKnight hat=heroes.hat.ArcherHood';

/** The default-locale text of the sample NPCs: names, greetings and what they say over their heads. */
export const SAMPLE_STRINGS: Record<string, string> = {
  'npcs.npc.1.name': 'Elder Rowan',
  'npcs.npc.1.greeting': 'Welcome to the lane, traveller. Rest a moment.',
  'npcs.npc.1.say.1': 'Fine weather on the lane today.',
  'npcs.npc.1.say.2': 'Mind the drop past the hill.',
  'npcs.npc.1.say.3': 'The potions in your bag heal 50.',
  'npcs.npc.2.name': 'Scout Mira',
  'npcs.npc.2.greeting': 'Keep your blade handy past the old wall.',
  'npcs.npc.2.say.1': 'Something is moving out there.',
  'npcs.npc.2.say.2': 'Come closer if you want to talk.',
  'npcs.npc.3.name': 'Trader Vell',
  'npcs.npc.3.greeting': 'Potions, blades and a shield that fits. Have a look.',
  'npcs.npc.3.say.1': 'Potions, cheap and fresh.',
  'npcs.npc.3.say.2': 'A blade for the road?',
  'npcs.npc.3.say.3': 'I buy what you no longer carry.',
  'npcs.npc.4.name': 'Warden Holt',
  'npcs.npc.4.greeting':
    'Bones have crept down from the old wall. Three of them, and the lane is ours.',
  'npcs.npc.4.say.1': 'Skeletons on the west ground.',
  'npcs.npc.4.say.2': 'Report back to me when it is done.',
};

export const SAMPLE_NPCS = [
  {
    id: 1,
    name: 'npcs.npc.1.name',
    sprite: TOWNSMAN,
    greeting: 'npcs.npc.1.greeting',
    say: ['npcs.npc.1.say.1', 'npcs.npc.1.say.2', 'npcs.npc.1.say.3'],
    say_every_ms: 9000,
    say_ms: 4500,
    roles: [],
    marker: 'talk',
  },
  {
    id: 2,
    name: 'npcs.npc.2.name',
    sprite: TOWNSMAN,
    greeting: 'npcs.npc.2.greeting',
    say: ['npcs.npc.2.say.1', 'npcs.npc.2.say.2'],
    say_every_ms: 11000,
    say_ms: 4500,
    roles: [],
    marker: 'talk',
  },
  {
    // The shop: the first shop row a new game has is number 2, so a game's own shop 1 is
    // free (the editor's forms and the tests use 1).
    id: 3,
    name: 'npcs.npc.3.name',
    sprite: TRADER,
    greeting: 'npcs.npc.3.greeting',
    say: ['npcs.npc.3.say.1', 'npcs.npc.3.say.2', 'npcs.npc.3.say.3'],
    say_every_ms: 12000,
    say_ms: 4500,
    roles: [{ role: 'shop', params: { shop: '2' } }],
    marker: 'talk',
  },
  {
    id: 4,
    name: 'npcs.npc.4.name',
    sprite: WARDEN,
    greeting: 'npcs.npc.4.greeting',
    say: ['npcs.npc.4.say.1', 'npcs.npc.4.say.2'],
    say_every_ms: 10000,
    say_ms: 4500,
    roles: [{ role: 'quests', params: {} }],
    marker: 'talk',
  },
] as const;

/**
 * Where they stand on the starter map (map 1): either side of the player's spawn, the quest
 * giver on the ground past the skeletons, and the trader east along the lane.
 */
export const SAMPLE_PLACEMENTS = [
  { id: 1, npc: 1, map: 1, x: 260, y: 32, facing: 'right' },
  { id: 2, npc: 2, map: 1, x: 640, y: 32, facing: 'left' },
  { id: 3, npc: 3, map: 1, x: 1200, y: 32, facing: 'left' },
  { id: 4, npc: 4, map: 1, x: 520, y: 32, facing: 'right' },
] as const;
