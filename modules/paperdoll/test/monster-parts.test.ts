import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SPRITE_DEF,
  isMonsterPart,
  LAYERS_BEFORE_B2_16B,
  MONSTER_LAYERS,
  PAPERDOLL_LAYERS,
  type ModuleContext,
  type ValidationContext,
} from '@mmorpg/sdk';
import { creationOptions, type CreationOption } from '@mmorpg/module-characters';
import {
  spriteDefs,
  withLaterLayers,
  withMonsterLayers,
  type SpriteDefRow,
} from '../src/content.js';
import { checkCreationParts } from '../src/creation.js';
import paperdoll from '../src/index.js';
import { decodeLook, encodeLook, type LookData } from '../src/messages.js';
import { SAMPLE_OPTIONS } from '../src/sample.js';

/**
 * Monster parts (B2.20) without a server: the new layers, sprite definitions that list them,
 * and player creation that offers them only when a game turns them on.
 */

/** The layers before B2.20, in their wire order. */
const OLD_LAYERS = [
  'cape_back',
  'hair_back',
  'body',
  'head',
  'face_overlay',
  'facial_hair',
  'legs',
  'feet',
  'torso',
  'belt',
  'hands',
  'accessory',
  'hair_front',
  'hat',
  'cape_front',
  'shield',
  'weapon_off',
  'weapon_main',
];

const def = (change: Partial<SpriteDefRow> = {}): SpriteDefRow =>
  spriteDefs.schema.parse({ ...DEFAULT_SPRITE_DEF, ...change });

const option = (o: Partial<CreationOption> & { key: string; category: string }) =>
  creationOptions.schema.parse(o);

/** The sample creation choices, as seed writes them. */
const SAMPLE = SAMPLE_OPTIONS.map(({ label: _, ...o }, i) =>
  option({ ...o, label: `paperdoll.creation.${o.key}`, sort_order: i }),
);

/** Runs a publish check over drafts, returning `severity key: message` lines. */
function issues(
  check: (v: ValidationContext) => void,
  drafts: { defs: SpriteDefRow[]; options?: CreationOption[] },
): string[] {
  const out: string[] = [];
  check({
    error: (message, key) => out.push(`error ${key}: ${message}`),
    warning: (message, key) => out.push(`warning ${key}: ${message}`),
    rows: ((d: unknown) =>
      d === spriteDefs
        ? drafts.defs
        : d === creationOptions
          ? (drafts.options ?? [])
          : []) as ValidationContext['rows'],
  });
  return out;
}
const spriteIssues = (defs: SpriteDefRow[]) =>
  issues((v) => spriteDefs.validate!(defs, v), { defs });

describe('monster layers (B2.20)', () => {
  it('come after the old layers, so looks keep their wire indexes', () => {
    expect(PAPERDOLL_LAYERS.slice(0, OLD_LAYERS.length)).toEqual(OLD_LAYERS);
    expect(PAPERDOLL_LAYERS.slice(OLD_LAYERS.length, 24)).toEqual(MONSTER_LAYERS.slice(0, 6));
    const look: LookData = {
      body: { part: 'lpc.male.body', palette: 'body.green' },
      head: { part: 'lpc.male.heads_orc_male', palette: 'body.green' },
      tail: { part: 'lpc.male.tail_wolf.fur_grey' },
      wings: { part: 'lpc.male.wings_bat.black' },
      ears_skin: { part: 'lpc.male.head_ears_wolf_skin', palette: 'body.green' },
    };
    const wire = encodeLook(look);
    expect(wire.map((w) => w.layer)).toEqual([2, 3, 18, 19, 23]);
    expect(decodeLook(wire)).toEqual(look);
    // A layer index this build does not know is dropped, not misread.
    expect(decodeLook([...wire, { layer: 250, part: 'lpc.male.x', palette: '' }])).toEqual(look);
  });

  it('are in every draw order of the default sprite definition, so tails and wings draw', () => {
    expect(DEFAULT_SPRITE_DEF.layer_order.length).toBeGreaterThan(1);
    for (const rule of DEFAULT_SPRITE_DEF.layer_order) {
      expect(rule.layers).toEqual(expect.arrayContaining([...MONSTER_LAYERS]));
    }
    expect(DEFAULT_SPRITE_DEF.creation_monster_parts).toBe(false);
    expect(spriteIssues([def()])).toEqual([]);
  });

  it('are added to sprite definitions saved before them, after the layers they list', () => {
    const migrate = spriteDefs.migrations![1]!;
    const v1 = {
      ...DEFAULT_SPRITE_DEF,
      creation_monster_parts: undefined,
      layer_order: [
        { animation: '*', direction: 'up', layers: ['shield', 'body', 'head'] },
        { animation: 'hurt', direction: '*', layers: ['body', 'wings'] },
        { animation: '*', direction: '*', layers: OLD_LAYERS },
      ],
    };
    const v2 = migrate(v1) as unknown as SpriteDefRow;
    expect(v2.layer_order).toEqual([
      {
        animation: '*',
        direction: 'up',
        layers: ['shield', 'body', 'head', ...MONSTER_LAYERS.slice(0, 6)],
      },
      // A layer already listed stays where it is and is not listed twice.
      {
        animation: 'hurt',
        direction: '*',
        layers: ['body', 'wings', 'tail', 'horns', 'fins', 'ears', 'ears_skin'],
      },
      // The six monster layers go after the rest; the layers of B2.16b are a later migration.
      { animation: '*', direction: '*', layers: PAPERDOLL_LAYERS.slice(0, 24) },
    ]);
    expect(v2.creation_monster_parts).toBe(false);
    expect(spriteIssues([spriteDefs.schema.parse(v2)])).toEqual([]);
    // A row with no draw orders stays without them; a turned-on flag stays on.
    expect(migrate({ key: 'bare' })).toEqual({
      key: 'bare',
      layer_order: [],
      creation_monster_parts: false,
    });
    expect(migrate({ key: 'on', creation_monster_parts: true }).creation_monster_parts).toBe(true);
    expect(withMonsterLayers(['tail'])).toEqual([
      'tail',
      'wings',
      'horns',
      'fins',
      'ears',
      'ears_skin',
    ]);
  });

  it('adds the layers of the whole LPC generator (B2.16b) to draw orders saved before them', () => {
    const migrate = spriteDefs.migrations![2]!;
    const before = [
      ...PAPERDOLL_LAYERS.slice(0, 24).filter((l) => l !== 'hat'),
      // A game that had put a later layer first keeps it where it is.
      'nose',
    ];
    const row = migrate({
      ...DEFAULT_SPRITE_DEF,
      layer_order: [{ animation: '*', direction: 'up', layers: before }],
    }) as unknown as SpriteDefRow;
    const layers = row.layer_order[0]!.layers;
    expect(layers.slice(0, before.length)).toEqual(before);
    // Everything the list has since is listed once, so nothing is dropped facing up.
    expect([...layers].sort()).toEqual([...PAPERDOLL_LAYERS].filter((l) => l !== 'hat').sort());
    expect(new Set(layers).size).toBe(layers.length);
    expect(spriteDefs.schemaVersion).toBe(3);
    expect(withLaterLayers(['body']).slice(0, 1)).toEqual(['body']);
    // Layers added after 24 start at the end of the list, which the wire format indexes.
    expect(LAYERS_BEFORE_B2_16B).toBe(24);
    expect(encodeLook({ nose: { part: 'lpc.male.head_nose_big' } })[0]!.layer).toBe(
      PAPERDOLL_LAYERS.indexOf('nose'),
    );
    expect(decodeLook(encodeLook({ backpack: { part: 'x', palette: 'cloth.red' } }))).toEqual({
      backpack: { part: 'x', palette: 'cloth.red' },
    });
  });

  it('warns when a definition other than default turns on monster parts at creation', () => {
    expect(spriteIssues([def({ key: 'default', creation_monster_parts: true })])).toEqual([]);
    expect(spriteIssues([def({ key: 'mobs', creation_monster_parts: true })])).toEqual([
      'warning mobs: only the default definition decides whether creation offers monster parts',
    ]);
    // The old unknown-layer refusal still holds for names that are not layers.
    expect(
      spriteIssues([
        def({ layer_order: [{ animation: '*', direction: '*', layers: ['body', 'antlers'] }] }),
      ]),
    ).toEqual(['error default: a draw order names unknown layer antlers']);
  });
});

describe('monster parts at player creation (B2.20)', () => {
  const ORC_HEAD = option({ key: 'orc', category: 'head', part: 'lpc.{body}.heads_orc_male' });
  const SKELETON = option({
    key: 'bones',
    category: 'skin',
    part: 'lpc.{body}.body_skeleton',
    layers: ['body'],
  });
  const TAIL = option({ key: 'cat-tail', category: 'tail', part: 'lpc.{body}.tail_cat.fur_tan' });
  // Not an LPC monster part by id, but put on a monster layer.
  const CUSTOM_WINGS = option({
    key: 'wings',
    category: 'back',
    part: 'lpc.{body}.cape_solid',
    layers: ['wings'],
  });
  const GREEN = option({
    key: 'skin-green',
    category: 'skin',
    palette: 'body.green',
    layers: ['body', 'head'],
  });

  it('knows monster parts by their LPC id', () => {
    for (const id of [
      'lpc.{body}.heads_orc_male',
      'lpc.male.heads_minotaur',
      'lpc.female.heads_jack.jack',
      'lpc.male.body_skeleton',
      'lpc.male.body_zombie.zombie',
      'lpc.muscular.tail_wolf.fur_grey',
      'lpc.male.wings_bat.black',
      'lpc.male.head_horns_curled',
      'lpc.male.head_fins_fin_short',
      'lpc.male.head_ears_wolf_skin',
      'lpc.{body}.head_ears_lykon',
      'lpc.female.head_ears_cat',
    ]) {
      expect(isMonsterPart(id), id).toBe(true);
    }
    for (const id of [
      'lpc.{body}.heads_human_{body}',
      'lpc.muscular.heads_human_male',
      'lpc.{body}.body',
      'lpc.male.hair_bob',
      'lpc.male.torso_armour_plate',
      'lpc.male.weapon_blunt_waraxe.waraxe',
      // Human and elf ears share the furry ears' prefix.
      'lpc.{body}.head_ears_elven',
      'lpc.male.head_ears_long',
      'lpc.female.head_ears_dragon',
      'lpc.male.head_ears_wolfish',
      'packs.monsters.body_slime',
      'heads_orc_male',
      '',
    ]) {
      expect(isMonsterPart(id), id).toBe(false);
    }
  });

  it('keeps the default creation as it is: the sample choices are human and publish', () => {
    expect(SAMPLE.length).toBeGreaterThan(0);
    for (const o of SAMPLE) {
      if (o.part) expect(isMonsterPart(o.part), o.key).toBe(false);
      for (const l of o.layers) expect(MONSTER_LAYERS as readonly string[], o.key).not.toContain(l);
    }
    expect(issues(checkCreationParts, { defs: [def()], options: SAMPLE })).toEqual([]);
  });

  it('refuses monster parts and parts on monster layers until a game turns them on', () => {
    const options = [...SAMPLE, ORC_HEAD, SKELETON, TAIL, CUSTOM_WINGS, GREEN];
    const hint = 'turn on creation_monster_parts in the default sprite definition to allow it';
    const refused = [
      `error orc: creation option orc offers a monster part (lpc.{body}.heads_orc_male): ${hint}`,
      `error bones: creation option bones offers a monster part (lpc.{body}.body_skeleton): ${hint}`,
      `error cat-tail: creation option cat-tail offers a monster part (lpc.{body}.tail_cat.fur_tan): ${hint}`,
      `error wings: creation option wings offers a monster part (lpc.{body}.cape_solid): ${hint}`,
    ];
    expect(issues(checkCreationParts, { defs: [def()], options })).toEqual(refused);
    // No sprite definition at all: off.
    expect(issues(checkCreationParts, { defs: [], options })).toEqual(refused);
    // Turned on in another definition only: still off.
    expect(
      issues(checkCreationParts, {
        defs: [def(), def({ key: 'mobs', creation_monster_parts: true })],
        options,
      }),
    ).toEqual(refused);
    // A skin colour alone is fine: it recolours what is worn and puts nothing on.
    expect(issues(checkCreationParts, { defs: [def()], options: [...SAMPLE, GREEN] })).toEqual([]);
    // The game turns them on in its default definition.
    expect(
      issues(checkCreationParts, {
        defs: [def({ creation_monster_parts: true })],
        options,
      }),
    ).toEqual([]);
  });

  it('never offers NPC-only layers, effects or the child body at creation, even with monster parts on', () => {
    const wheelchair = option({
      key: 'chair',
      category: 'wheelchair',
      part: 'lpc.{body}.wheelchair',
    });
    const wound = option({ key: 'cut', category: 'x', layers: ['wound_arm'] });
    const child = option({ key: 'kid', category: 'body', part: 'lpc.child.body' });
    const options = [...SAMPLE, wheelchair, wound, child];
    for (const defs of [[def()], [def({ creation_monster_parts: true })]]) {
      const found = issues(checkCreationParts, { defs, options });
      expect(found).toHaveLength(3);
      expect(found[0]).toMatch(/^error chair: .*wheelchair layer/);
      expect(found[1]).toMatch(/^error cut: .*wound_arm layer/);
      expect(found[2]).toMatch(/^error kid: .*child body part/);
    }
  });

  it('is a publish check: the module registers it with the content registry', async () => {
    const { ctx, calls } = recording();
    await paperdoll.register!(ctx);
    const added = calls.filter((c) => c.path === 'content.addValidator');
    expect(added.map((c) => c.args[0])).toEqual([
      'paperdoll.creation-parts',
      'paperdoll.look-references',
    ]);
    const check = added[0]!.args[1] as (v: ValidationContext) => void;
    expect(check).toBe(checkCreationParts);
    expect(issues(check, { defs: [def()], options: [...SAMPLE, ORC_HEAD] })).toHaveLength(1);
  });
});

/**
 * A module context that records every call and does nothing else, to see what a module's
 * register() asks the kernel for without a server.
 */
function recording(): { ctx: ModuleContext; calls: { path: string; args: unknown[] }[] } {
  const calls: { path: string; args: unknown[] }[] = [];
  const node = (path: string): unknown =>
    new Proxy(() => undefined, {
      get: (_, key) => node(path ? `${path}.${String(key)}` : String(key)),
      apply: (_, __, args: unknown[]) => void calls.push({ path, args }),
    });
  return { ctx: node('') as ModuleContext, calls };
}
