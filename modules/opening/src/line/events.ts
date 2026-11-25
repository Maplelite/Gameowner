import { FACTIONS, MAPS } from '../ids.js';
import { px } from '../tidewick/build.js';
import { CAPITAL_SPOTS } from '../capitals/layout.js';
import { FERRY_SPOTS } from '../capitals/ferry.js';
import { MS } from '../story/ids.js';
import type { Has } from '../story/events.js';
import { FQ, GANGWAY_AT, LINE, WATCH_AT } from './ids.js';

/**
 * The faction line's scripts (opening.md B15): E3 and E4 (the recruiters' stories), E6 (Two
 * Roads, the choice), E7 (Across the Water, the ferry), the lighthouse watch of FQ-02 and the
 * gangway that runs E6. Text is registered beside the command that shows it.
 *
 * Like the island story, each builder takes `has` (is a module loaded?) and leaves out what
 * it cannot use, so the seed still publishes with a module off.
 */

/** The game text of the line: `opening.line.<id>`. */
export const LINE_STRINGS: Record<string, string> = {};
const t = (id: string, text: string): string => {
  const key = `opening.line.${id}`;
  LINE_STRINGS[key] = text;
  return key;
};

type Cmd = { command: string; params?: Record<string, unknown>; indent?: number };
const cmd = (command: string, params: Record<string, unknown> = {}, indent = 0): Cmd => ({
  command,
  params,
  indent,
});

/** A box of the speaker's words; `name` is a string key (a NPC's name), '' for the event's own. */
const say = (pages: string[], name = '', indent = 0) =>
  cmd('events.show-text', { pages, speaker: name ? 'none' : 'self', name }, indent);

const choices = (list: string[], cancel: number, indent = 0) =>
  cmd('events.choices', { choices: list, cancel, text: '', speaker: 'self', name: '' }, indent);

const when = (index: number, indent = 0) => cmd('events.when', { index }, indent);
const end = (indent = 0) => cmd('events.end', {}, indent);

const node = (quest: number, state: string, step?: number) => ({
  condition: 'quests.state',
  params: { quest, state, ...(step ? { step } : {}) },
});
const cond = (when: Record<string, unknown>) => ({ kind: 'condition', when });
const ifQuest = (quest: number, state: string, indent = 0) =>
  cmd('events.if', { condition: cond(node(quest, state)) }, indent);

// ----------------------------------------------------------------- the recruiters

interface Patron {
  /** The island NPC's key: `opening.npc.<who>` is the name. */
  who: 'elsabet' | 'idris';
  /** The first quest (the watch, or the lamps) and the story quest. */
  first: number;
  story: number;
  /** E3 or E4. */
  e: 'e3' | 'e4';
}

const PATRONS: Record<Patron['who'], Patron> = {
  elsabet: { who: 'elsabet', first: FQ(2), story: FQ(4), e: 'e3' },
  idris: { who: 'idris', first: FQ(3), story: FQ(5), e: 'e4' },
};

const HI = {
  elsabet: t(
    'elsabet.hi',
    'Dame Elsabet Corran, of the Lantern Order. Light that is not guarded is stolen.\n\nHear Captain Idris too. Listen to both.',
  ),
  idris: t(
    'idris.hi',
    'Captain Idris Calde, of the Lampwrights. A lamp in every window, that is my trade.\n\nHear Dame Elsabet too. Listen to both.',
  ),
};

const OFFER = {
  elsabet: t(
    'elsabet.offer',
    'The Order keeps a watch, even here. Cave Bats foul the lighthouse. Clear ten of them, then stand watch at the lantern in the loft for thirty seconds.',
  ),
  idris: t(
    'idris.offer',
    'A Sun-lamp is a small thing. Here are four. Take one each to Odo, Abel, Oona and Liesl, and say it is from me.',
  ),
};

const REMIND = {
  elsabet: t(
    'elsabet.remind',
    'Ten Cave Bats first. Then the lantern in the lighthouse loft: hold your post for thirty seconds.',
  ),
  idris: t('idris.remind', 'Odo, Abel, Oona and Liesl. One lamp each. They will not bite.'),
};

const DONE = {
  elsabet: t('elsabet.done', 'You kept your post. That is all the Order ever asks.'),
  idris: t('idris.done', 'See their faces? That is what light is for.'),
};

const AGAIN = {
  elsabet: t('elsabet.again', 'Come and talk to me when you are ready for the Order’s story.'),
  idris: t('idris.again', 'Come back when you have a minute. I will tell you how the lamps began.'),
};

/** E3: the knight's story. */
const E3 = {
  lines: [
    t(
      'e3.1',
      'Three hundred years ago the Lantern fell. A piece fell on our highlands. It burned so bright the lake boiled for a month.',
    ),
    t(
      'e3.2',
      'Queen Maudra the First built a cathedral around it and set knights to guard it. We are those knights.',
    ),
    t(
      'e3.3',
      'Light that is not guarded is stolen. Solmara cut theirs into a thousand lamps. Now their lamps fail, and they look north at ours.',
    ),
  ],
  asks: [
    [
      t('e3.c1', 'Why guard it?'),
      t('e3.a1', 'The first winter, raiders came. Forty knights held the lake bridge.'),
    ],
    [t('e3.c2', 'What is Candlemere like?'), t('e3.a2', 'White stone, cold water, warm halls.')],
    [t('e3.c3', 'Why do people wash up here?'), t('e3.a3', 'No one knows. The cat seems to.')],
  ],
  enough: [
    t('e3.c4', 'I have heard enough.'),
    t('e3.a4', 'If you choose the north, I will be on the ferry with you.'),
  ],
};

/** E4: the captain's story. */
const E4 = {
  lines: [
    t(
      'e4.1',
      'The Lantern fell, aye. A piece landed in our dunes and burned in the sand for a year.',
    ),
    t(
      'e4.2',
      'Old Hesper Lampwright cut it into a thousand cores. Now every street has a lamp, and no child sleeps in the dark.',
    ),
    t(
      'e4.3',
      'Aurenhold locked theirs in a church. Now our lamps are dying, and theirs still shines. Funny, that.',
    ),
  ],
  asks: [
    [t('e4.c1', 'Why share it?'), t('e4.a1', 'A lamp in every window beats one sun in a box.')],
    [
      t('e4.c2', 'What is Port Saffron like?'),
      t('e4.a2', 'Domes, awnings, spice on the wind, gulls stealing your lunch.'),
    ],
    [
      t('e4.c3', 'Why do people wash up here?'),
      t('e4.a3', 'Sailors say the cat runs this island. I have met the cat. I believe them.'),
    ],
  ],
  enough: [
    t('e4.c4', 'I have heard enough.'),
    t('e4.a4', 'If you choose the south, save me a seat on that ferry.'),
  ],
};

/**
 * A recruiter's script, run in place of a greeting. In order: hand in the first quest, tell the
 * story (when its quest is open), remind, offer the first quest, or greet.
 */
function patronScript(p: Patron): Cmd[] {
  const story = p.e === 'e3' ? E3 : E4;
  const nameKey = `opening.npc.${p.who}`;
  const list: Cmd[] = [
    // The first quest is ready: hand it in.
    ifQuest(p.first, 'ready'),
    say([DONE[p.who]], nameKey, 1),
    cmd('quests.complete', { quest: p.first }, 1),
    say([AGAIN[p.who]], nameKey, 1),
    cmd('events.exit', {}, 1),
    end(),
    // The story is open (offered, or begun and left; at level 10 it is open to all, W4): tell it.
    cmd(
      'events.if',
      {
        condition: cond({
          any: [
            node(p.story, 'going'),
            node(p.story, 'available'),
            {
              all: [
                { condition: 'characters.level', params: { min: 10 } },
                { not: node(p.story, 'complete') },
              ],
            },
          ],
        }),
      },
      0,
    ),
    cmd('events.jump', { label: 'story' }, 1),
    end(),
    // The first quest is going: remind.
    ifQuest(p.first, 'going'),
    say([REMIND[p.who]], nameKey, 1),
    cmd('events.exit', {}, 1),
    end(),
    // Offer the first quest.
    ifQuest(p.first, 'available'),
    say([OFFER[p.who]], nameKey, 1),
    cmd('quests.start', { quest: p.first }, 1),
    cmd('events.exit', {}, 1),
    end(),
    say([HI[p.who]], nameKey),
    cmd('events.exit'),
    cmd('events.label', { name: 'story' }),
    ifQuest(p.story, 'going'),
    cmd('events.else'),
    cmd('quests.start', { quest: p.story, force: true }, 1),
    end(),
    say(story.lines, nameKey),
    cmd('events.label', { name: 'ask' }),
    choices([...story.asks.map((a) => a[0]!), story.enough[0]!], 3),
    ...story.asks.flatMap(([, answer], i) => [
      when(i),
      say([answer!], nameKey, 1),
      cmd('events.jump', { label: 'ask' }, 1),
    ]),
    when(3),
    say([story.enough[1]!], nameKey, 1),
    end(),
    ifQuest(p.story, 'active'),
    cmd('quests.advance', { quest: p.story, key: 'story' }, 1),
    end(),
    cmd('quests.complete', { quest: p.story }),
  ];
  return list;
}

// ----------------------------------------------------------------- E6, Two Roads

interface Realm {
  key: 'aurenhold' | 'solmara';
  faction: number;
  /** The recruiter on the ferry (the island NPC's key). */
  envoy: 'elsabet' | 'idris';
  ferry: number;
}

const REALMS: Record<Realm['key'], Realm> = {
  aurenhold: {
    key: 'aurenhold',
    faction: FACTIONS.aurenhold,
    envoy: 'elsabet',
    ferry: MAPS.ferryAurenhold,
  },
  solmara: { key: 'solmara', faction: FACTIONS.solmara, envoy: 'idris', ferry: MAPS.ferrySolmara },
};

const E6 = {
  teacher: t('e6.teacher', 'The ferry sails for those who are ready. Come back at level 7.'),
  once: t('e6.once', 'The ferry sails once for each of you. Once.'),
  work: t(
    'e6.work',
    'Liesl’s orchard still has work for you. Once you sail, you cannot come back.',
  ),
  choices: [
    t('e6.c1', 'Aurenhold'),
    t('e6.c2', 'Solmara'),
    t('e6.c3', 'Tell me about them again'),
    t('e6.c4', 'Not yet'),
  ],
  about: [
    t(
      'e6.about1',
      'Aurenhold keeps the fallen light in a white city on a lake. Cold water, warm halls, and a guard on every bridge.',
    ),
    t(
      'e6.about2',
      'Solmara shares the light in a thousand lamps, in a port of domes and spice, with the sun on the sea.',
    ),
  ],
  welcome: {
    aurenhold: t('e6.welcome1', 'The Order will be glad of you.'),
    solmara: t('e6.welcome2', 'The Guild will be glad of you.'),
  },
  confirm: {
    aurenhold: [
      t(
        'e6.sure1',
        'Aurenhold. Your home is Candlemere. Your enemy is Solmara. Your name shows in teal, with the Lantern.',
      ),
      t(
        'e6.sure.rules',
        'Parties, guilds, trade and mail stay within your side. Chat and the auction house are shared.',
      ),
      t('e6.sure.island', 'You cannot visit the island again.'),
      t(
        'e6.sure.switch',
        'Switching is rare and costly: a quest, 300,000 gold and 30 days between switches. Honor and rank start again at zero.',
      ),
    ],
    solmara: [
      t(
        'e6.sure2',
        'Solmara. Your home is Port Saffron. Your enemy is Aurenhold. Your name shows in gold, with the Sun-lamp.',
      ),
      t(
        'e6.sure.rules',
        'Parties, guilds, trade and mail stay within your side. Chat and the auction house are shared.',
      ),
      t('e6.sure.island', 'You cannot visit the island again.'),
      t(
        'e6.sure.switch',
        'Switching is rare and costly: a quest, 300,000 gold and 30 days between switches. Honor and rank start again at zero.',
      ),
    ],
  },
  sure: [
    t('e6.yes1', 'Sail for Aurenhold'),
    t('e6.yes2', 'Sail for Solmara'),
    t('e6.no', 'Not yet'),
  ],
};

/** Where the ferry puts the player to stand: on the deck. */
const DECK = { x: px(FERRY_SPOTS.player.x), y: px(FERRY_SPOTS.player.y) };

const toFerry = (r: Realm, indent: number): Cmd[] => [
  cmd('events.transfer', { map: r.ferry, ...DECK }, indent),
];

/**
 * E6, Two Roads. A player who chose already (and was cut off on the way) goes straight to
 * their ferry; a player without level 10 and a family is turned away; the rest choose,
 * confirm, and sail.
 */
function twoRoads(has: Has): Cmd[] {
  const teague = 'opening.npc.teague';
  const list: Cmd[] = [];
  // Chosen already: the ferry is the only way on.
  if (has('factions')) {
    for (const r of Object.values(REALMS)) {
      list.push(
        cmd('events.if', {
          condition: cond({ condition: 'factions.side', params: { faction: r.faction } }),
        }),
        ...toFerry(r, 1),
        cmd('events.exit', {}, 1),
        end(),
      );
    }
  }
  // Level 10 and a family.
  list.push(
    cmd('events.if', { condition: { kind: 'level', op: '>=', value: 7 } }),
    cmd('events.else'),
    say([E6.teacher], teague, 1),
    cmd('events.exit', {}, 1),
    end(),
  );
  // No job needed: the job is picked in the capital (owner, 19 November).
  list.push(say([E6.once], teague));
  if (has('quests')) {
    list.push(
      cmd('events.if', {
        condition: cond({ any: [MS(12), MS(13), MS(15)].map((q) => node(q, 'going')) }),
      }),
      say([E6.work], teague, 1),
      end(),
    );
  }
  list.push(cmd('events.label', { name: 'ask' }), choices(E6.choices, 3));
  const realms = [REALMS.aurenhold, REALMS.solmara];
  realms.forEach((r, i) => {
    list.push(
      when(i),
      say([E6.welcome[r.key]], `opening.npc.${r.envoy}`, 1),
      say(E6.confirm[r.key], teague, 1),
      choices([E6.sure[i]!, E6.sure[2]!], 1, 1),
      when(0, 1),
      ...(has('quests')
        ? [
            cmd('events.if', { condition: cond(node(FQ(6), 'available')) }, 2),
            cmd('quests.start', { quest: FQ(6) }, 3),
            end(2),
          ]
        : []),
      cmd('faction.choose', { faction: r.faction }, 2),
      ...(has('quests') ? [cmd('quests.advance', { quest: FQ(6), key: 'choose' }, 2)] : []),
      ...toFerry(r, 2),
      cmd('events.exit', {}, 2),
      when(1, 1),
      cmd('events.jump', { label: 'ask' }, 2),
      end(1),
    );
  });
  list.push(
    when(2),
    say(E6.about, teague, 1),
    cmd('events.jump', { label: 'ask' }, 1),
    when(3),
    end(),
  );
  return list;
}

// ----------------------------------------------------------------- E7, Across the Water

const E7 = {
  cat: t('e7.cat', 'The cat watches you go. It does not wave. It is a cat.'),
  choices: [t('e7.keep', 'Keep watching'), t('e7.skip', 'Skip the crossing')],
  mist: t('e7.mist', 'The ferry slides out, and the mist thickens round the boat.'),
  gone: t('e7.gone', 'The mist closes behind you. Firstlight Isle is gone.'),
  skipped: t('e7.skipped', 'You turn from the rail. The crossing passes without you.'),
  near: t('e7.near', 'Not far now.'),
};

/** The ferry's crossing: ride, set `left_island`, mail the welcome letter, land at the docks. */
function crossing(r: Realm, has: Has): Cmd[] {
  const envoy = `opening.npc.${r.envoy}`;
  const landing =
    r.key === 'aurenhold'
      ? { map: MAPS.candlemere, x: px(CAPITAL_SPOTS.docks.x), y: px(CAPITAL_SPOTS.docks.y) }
      : { map: MAPS.portSaffron, x: px(CAPITAL_SPOTS.docks.x), y: px(CAPITAL_SPOTS.docks.y) };
  return [
    say([E7.cat], 'opening.npc.kichi'),
    choices(E7.choices, 1),
    when(0),
    say([E7.mist], '', 1),
    cmd('events.wait', { ms: 2000 }, 1),
    say([E7.gone], '', 1),
    when(1),
    say([E7.skipped], '', 1),
    end(),
    say([E7.near], envoy),
    ...(has('quests')
      ? [
          cmd('events.if', { condition: cond(node(FQ(7), 'available')) }),
          cmd('quests.start', { quest: FQ(7) }, 1),
          end(),
          cmd('events.if', { condition: cond(node(FQ(7), 'going')) }),
          cmd('quests.advance', { quest: FQ(7), key: 'ride' }, 1),
          end(),
        ]
      : []),
    ...(has('mail')
      ? [cmd('mail.send', { template: LINE.mail[r.key], request: 'opening.welcome' })]
      : []),
    // Last, so a ride that was cut off starts again (the page waits for this switch).
    cmd('events.control-switch', { id: LINE.switches.leftIsland, state: 'on' }),
    cmd('events.transfer', landing),
  ];
}

// ----------------------------------------------------------------- the rows

const GANGWAY_NAME = t('gangway', 'Board the ferry');
const WATCH = {
  name: t('watch', 'Keep watch'),
  start: t('watch.1', 'You take your post at the lantern. Hold it for thirty seconds.'),
  done: t('watch.2', 'Thirty seconds. The light held, and so did you.'),
};
const WELCOME = {
  aurenhold: {
    sender: t('welcome.aurenhold.sender', 'Dame Elsabet Corran'),
    subject: t('welcome.aurenhold.subject', 'Welcome'),
    body: t(
      'welcome.aurenhold.body',
      'You are in Candlemere now. Find the cathedral steps, and I will be waiting. The Order is glad of you. E.C.',
    ),
  },
  solmara: {
    sender: t('welcome.solmara.sender', 'Captain Idris Calde'),
    subject: t('welcome.solmara.subject', 'Welcome'),
    body: t(
      'welcome.solmara.body',
      'You are in Port Saffron now. Find the Lighthouse Plaza, and I will be waiting. The Guild is glad of you. I.C.',
    ),
  },
};

export const SWITCH_ROWS = [{ id: LINE.switches.leftIsland, name: 'left_island', scope: 'player' }];

/** Common events: the two recruiters, and E6. */
export function lineCommonRows(has: Has): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  if (has('quests')) {
    rows.push(
      {
        id: LINE.common.elsabet,
        name: 'Dame Elsabet (E3)',
        commands: patronScript(PATRONS.elsabet),
      },
      { id: LINE.common.idris, name: 'Captain Idris (E4)', commands: patronScript(PATRONS.idris) },
    );
  }
  rows.push({ id: LINE.common.twoRoads, name: 'E6 Two Roads', commands: twoRoads(has) });
  return rows;
}

/** The map events and their pages: the gangway, the watch and the two ferries' crossings. */
export function lineMapEventRows(has: Has): {
  events: Record<string, unknown>[];
  pages: Record<string, unknown>[];
} {
  const ev = (id: number, name: string, map: number, x: number, y: number, size = 32) => ({
    id,
    name,
    map,
    x: Math.round(x),
    y: Math.round(y),
    size,
    self_scope: 'player',
  });
  const page = (id: number, event: number, p: Record<string, unknown>) => ({
    id,
    event,
    page: 1,
    conditions: {},
    look: '',
    solid: false,
    priority: 'same',
    trigger: 'action',
    runs_for: 'player',
    range: 0,
    commands: [],
    ...p,
  });
  const events = [
    ev(LINE.events.gangway, GANGWAY_NAME, GANGWAY_AT.map, GANGWAY_AT.x, GANGWAY_AT.y, 64),
  ];
  const pages = [
    page(7411, LINE.events.gangway, {
      look: 'object:opening-objects/lamp-post',
      range: 48,
      commands: [cmd('events.call-common', { id: LINE.common.twoRoads })],
    }),
  ];
  if (has('quests')) {
    events.push(ev(LINE.events.watch, WATCH.name, WATCH_AT.map, WATCH_AT.x, WATCH_AT.y));
    pages.push(
      page(7412, LINE.events.watch, {
        look: 'object:opening-objects/lamp-post',
        // Only for the watch step of FQ-02.
        conditions: { when: node(FQ(2), 'active', 2) },
        range: 48,
        commands: [
          say([WATCH.start]),
          cmd('events.wait', { ms: 30_000 }),
          say([WATCH.done]),
          cmd('quests.advance', { quest: FQ(2), key: 'watch' }),
        ],
      }),
    );
  }
  // The ferries: the crossing starts when the player arrives and runs until `left_island`.
  const ferries: [number, Realm, number][] = [
    [LINE.events.ferryAurenhold, REALMS.aurenhold, 7413],
    [LINE.events.ferrySolmara, REALMS.solmara, 7415],
  ];
  for (const [id, r, pageId] of ferries) {
    events.push(ev(id, '', r.ferry, px(FERRY_SPOTS.player.x), px(FERRY_SPOTS.player.y), 64));
    pages.push(
      page(pageId, id, { trigger: 'autorun', commands: crossing(r, has) }),
      page(pageId + 1, id, {
        page: 2,
        conditions: { switch: LINE.switches.leftIsland },
        trigger: 'none',
      }),
    );
  }
  return { events, pages };
}

/** The welcome letter of each patron, mailed on landing (FQ-07). */
export function welcomeTemplates(): Record<string, unknown>[] {
  return (['aurenhold', 'solmara'] as const).map((k) => ({
    key: LINE.mail[k],
    ...WELCOME[k],
    gold: 0,
    items: [],
    expire_days: 0,
    on_expire: 'delete',
  }));
}

/** The items of the line: a lamp to give, two keepsakes. */
export const LINE_ITEMS = [
  {
    id: LINE.items.sunLamp,
    key: 'sun_lamp',
    name: 'Little Sun-lamp',
    about: 'A small lamp that holds the sun. Give it to someone.',
  },
  {
    id: LINE.items.lanternPin,
    key: 'lantern_pin',
    name: 'Lantern Order Pin',
    about: 'Given for keeping the watch. A keepsake.',
  },
  {
    id: LINE.items.lampwrightBadge,
    key: 'lampwright_badge',
    name: 'Lampwright’s Badge',
    about: 'Given for sharing the light. A keepsake.',
  },
];
for (const i of LINE_ITEMS) {
  LINE_STRINGS[`opening.item.${i.key}`] = i.name;
  LINE_STRINGS[`opening.item.${i.key}.about`] = i.about;
}
