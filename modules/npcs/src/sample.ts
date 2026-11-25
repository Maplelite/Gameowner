/**
 * The first characters a new game has standing on its starter map, drawn from the character
 * rig (so they need no other art) and saying a line over their heads now and then, as
 * MapleStory's townspeople do. A game adds its own; these are here so a new game has someone
 * to meet, and the chat balloon has something to show.
 */

/** A townsman's look, as the rig's parts name it (what a player wears, worn by an NPC). */
const TOWNSMAN =
  'body=heroes.body.Elf head=heroes.head.Elf hair_front=heroes.hair_front.Hair7 torso=heroes.torso.NinjaTunic';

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
    marker: 'talk',
  },
] as const;

/** Where they stand on the starter map (map 1): either side of the player's spawn. */
export const SAMPLE_PLACEMENTS = [
  { id: 1, npc: 1, map: 1, x: 260, y: 32, facing: 'right' },
  { id: 2, npc: 2, map: 1, x: 640, y: 32, facing: 'left' },
] as const;
