/**
 * The first quest a new game has: the warden on the starter map asks for three skeletons and
 * pays in gold, experience and potions. It is quest 1, is given by the sample warden (NPC 4)
 * and points at the skeletons' ground, so a new character has something to do from the start.
 * A game writes its own quests; this one shows the log, the marker, the arrow and a hand-in.
 */
export const SAMPLE_QUEST_STRINGS: Record<string, string> = {
  'quests.quest.1.name': 'Bones on the Lane',
  'quests.quest.1.summary':
    'Skeletons have crept down from the old wall onto the west ground. Warden Holt wants three of them put down.',
};

export const SAMPLE_QUESTS = [
  {
    id: 1,
    name: 'quests.quest.1.name',
    summary: 'quests.quest.1.summary',
    level: 1,
    heading: 'main',
    giver: 4,
    turn_in: 4,
    steps: [
      {
        objectives: [
          {
            kind: 'kill',
            mob: 1,
            count: 3,
            point: { map: 1, x: 420, y: 32 },
          },
        ],
      },
    ],
    rewards: {
      exp: 40,
      gold: 120,
      items: [{ item: 7, quantity: 3 }],
    },
    repeat: 'once',
  },
];
