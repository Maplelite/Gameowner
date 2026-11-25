import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';
import {
  EFFECT_LAYERS,
  NPC_ONLY_LAYERS,
  PAPERDOLL_LAYERS,
  type LpcCredit,
  type LpcManifest,
  type LpcPart,
  type LpcPartsFile,
  packLpcPart,
} from '@mmorpg/shared';
import { writeSheets, type SheetJob } from './sheets.js';

/**
 * Imports LPC art from a checkout of the Universal LPC Spritesheet Character Generator
 * (review D24). Each item's per-animation sheets are composed into one sheet in the LPC
 * universal layout the default paper-doll preset uses, and every sheet must have a
 * credit line or the import fails.
 */

const FRAME = 64;

/** Preset animations and their first row in the universal layout; stand reuses walk. */
const ANIMATIONS = [
  { name: 'spellcast', row: 0, rows: 4 },
  { name: 'thrust', row: 4, rows: 4 },
  { name: 'walk', row: 8, rows: 4 },
  { name: 'slash', row: 12, rows: 4 },
  { name: 'shoot', row: 16, rows: 4 },
  { name: 'hurt', row: 20, rows: 1 },
] as const;

/** Animations a weapon is held out for (the preset's armed ones). */
const ATTACK_ANIMATIONS = ['spellcast', 'thrust', 'slash', 'shoot'];

/**
 * LPC animations outside the universal layout that the preset plays (B2.14), copied as
 * one-animation sheets. Jump, sit, emote and climb wait for the gameplay that uses them.
 */
export const EXTRA_ANIMATIONS = ['idle', 'run', 'combat_idle'] as const;

/**
 * LPC custom animations the preset can play: big frames (centred on the body frame) for
 * one preset animation. Others (backslash, tools) are skipped.
 */
export const BIG_ANIMATIONS: Record<string, { animation: string; frameSize: number }> = {
  slash_oversize: { animation: 'slash', frameSize: 192 },
  thrust_oversize: { animation: 'thrust', frameSize: 192 },
  slash_128: { animation: 'slash', frameSize: 128 },
  walk_128: { animation: 'walk', frameSize: 128 },
};

/** LPC item types to paper-doll slots (design 4). Types not listed are skipped. */
export const SLOT_BY_TYPE: Record<string, string> = {
  body: 'body',
  head: 'head',
  hair: 'hair_front',
  ponytail: 'hair_front',
  beard: 'facial_hair',
  mustache: 'facial_hair',
  // Special eyes (a cyclops). Glasses and eye patches are the generator's `facial_eyes`.
  eyes: 'face_overlay',
  facial_eyes: 'glasses',
  // Expressions are faces: eyes and brows drawn over the head, in the eye colour (B2.16b).
  expression: 'expression',
  // Helmet crests, plumes and horns; the generator's `hat_accessory` is a layer of its own.
  accessory: 'helmet_accessory',
  legs: 'legs',
  dress: 'legs',
  shoes: 'feet',
  socks: 'feet',
  gloves: 'hands',
  clothes: 'torso',
  armour: 'torso',
  chainmail: 'torso',
  jacket: 'torso',
  vest: 'torso',
  belt: 'belt',
  sash: 'belt',
  cape: 'cape_back',
  hat: 'hat',
  headcover: 'hat',
  bandana: 'hat',
  shield: 'shield',
  weapon: 'weapon_main',
  necklace: 'accessory',
  neck: 'accessory',
  // Monster parts (B2.20). Each has a front and a back layer at its own depth, so it draws
  // in front of the body or behind it by facing.
  tail: 'tail',
  wings: 'wings',
  horns: 'horns',
  fins: 'fins',
};

/**
 * Furry ears (B2.20) and their skin-coloured insides, by LPC type. Side and top ears share
 * a slot. The side ones have the type `ears`, as the human and elf ears in head/ears/ do,
 * so furry ears are known by their folder; the human ears have no slot yet.
 */
export const FURRY_EAR_SLOTS: Record<string, string> = {
  ears: 'ears',
  furry_ears: 'ears',
  ears_inner: 'ears_skin',
  furry_ears_skin: 'ears_skin',
};

/**
 * Human and elf ears and their skin-coloured insides, by LPC type (the furry ones have
 * FURRY_EAR_SLOTS). Both have the type names the furry ears have; the folder tells them apart.
 */
export const HUMAN_EAR_SLOTS: Record<string, string> = {
  ears: 'human_ears',
  ears_inner: 'human_ears_inner',
};

/**
 * The paper-doll layer of a sheet definition (a path under sheet_definitions/). A kind with
 * no entry in SLOT_BY_TYPE has the layer of its own name when there is one (B2.16b: trims,
 * overlays, backpacks and the rest each have one, drawn at the depth the generator gives
 * its art). Undefined when the kind has none.
 */
export function slotOf(def: string, type: string | undefined): string | undefined {
  if (!type) return undefined;
  if (type === 'ears' || type === 'ears_inner') {
    return def.startsWith('head/furry_ears/') ? FURRY_EAR_SLOTS[type] : HUMAN_EAR_SLOTS[type];
  }
  if (def.startsWith('head/furry_ears/')) return FURRY_EAR_SLOTS[type];
  return (
    SLOT_BY_TYPE[type] ??
    ((PAPERDOLL_LAYERS as readonly string[]).includes(type) ? type : undefined)
  );
}

/** Whether a layer is for NPC looks (a wheelchair) or effects (wounds), not creation. */
export function useOf(slot: string): LpcPart['use'] {
  if ((NPC_ONLY_LAYERS as readonly string[]).includes(slot)) return 'npc';
  if ((EFFECT_LAYERS as readonly string[]).includes(slot)) return 'effect';
  return undefined;
}

/** Body types creation does not offer: the generator's children are for NPC looks. */
export const NPC_ONLY_BODY_TYPES = ['child'];

export interface Selection {
  bodyTypes: string[];
  /**
   * Sheet definition paths under sheet_definitions/, or `all`. An item may take fewer body
   * types than the selection: bows skip the muscular body, which has no shoot art.
   */
  items: (string | { def: string; variants?: string[]; bodyTypes?: string[] })[] | 'all';
  /** Pre-coloured items: how many variants to take when the item lists none. */
  variants?: number;
}

export interface ImportOptions {
  /** The generator checkout. */
  source: string;
  out: string;
  selection: Selection;
  repository?: string;
  commit: string;
  /** Worker threads writing sheets (default: one, in this thread). */
  threads?: number;
}

export interface ImportReport {
  parts: number;
  sheets: number;
  /** Items not imported (whole item, or for one body type), each with its reason. */
  skipped: string[];
}

/** What `skipped.json` lists: everything the import could not take, with the reason. */
export interface SkippedFile {
  /** Items (or an item for one body type) that gave no part. */
  items: { def: string; bodyType?: string; reason: string }[];
  /** Layers of imported items that were left out (animations the preset does not play). */
  layers: { def: string; bodyType: string; layer: string; reason: string }[];
  /** Items the generator draws for no art of a body type, counted by body type (not a loss). */
  noArt: Record<string, number>;
  /** Colour slots that cannot be recoloured: they keep the colours they are drawn in. */
  recolors: { def: string; slot: string; material?: string; reason: string }[];
}

interface Recolor {
  material?: string;
  /** `<version>.<name>` of the palette the sheets are drawn in, when not the material's base. */
  base?: string | null;
  /** The colours the sheets are drawn in, when they are no named palette. */
  source?: string[] | null;
}

interface SheetDef {
  name: string;
  type_name?: string;
  variants?: string[];
  /** One recolour, a list, or named colour slots (`color_1`, `color_2`) for multi-colour items. */
  recolors?: Recolor | Recolor[] | Record<string, Recolor>;
  credits?: LpcCredit[];
  /** `${key}` in a sheet path by the value to put there (an expression follows its head). */
  replace_in_path?: Record<string, Record<string, string>>;
  [layer: `layer_${number}`]: Record<string, unknown> | undefined;
}

async function listDefs(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.name.endsWith('.json') && !e.name.startsWith('meta_')) out.push(p);
    }
  };
  await walk(root);
  return out.map((p) => relative(root, p).split(sep).join('/')).sort();
}

/** Rows of a CSV file: fields split on commas; quoted fields may hold commas and `""`. */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endField = () => {
    row.push(field.trim());
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') endField();
    else if (ch === '\n') {
      endField();
      rows.push(row);
      row = [];
    } else if (ch !== '\r') field += ch;
  }
  if (field.trim() || row.length > 0) {
    endField();
    rows.push(row);
  }
  return rows;
}

/**
 * The generator's per-file credits (`CREDITS.csv`, one row per sheet), by sheet path under
 * spritesheets/. Empty when the checkout has none.
 */
export async function fileCredits(source: string): Promise<Map<string, LpcCredit>> {
  const path = join(source, 'CREDITS.csv');
  const out = new Map<string, LpcCredit>();
  if (!existsSync(path)) return out;
  const list = (v: string | undefined) =>
    (v ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  for (const [file, notes, authors, licenses, urls] of csvRows(await readFile(path, 'utf8')).slice(
    1,
  )) {
    if (!file) continue;
    out.set(file, {
      file,
      notes: notes ?? '',
      authors: list(authors),
      licenses: list(licenses),
      urls: list(urls),
    });
  }
  return out;
}

/** The `credits` entries covering an LPC sheet path (a path under spritesheets/). */
function creditsFor(credits: LpcCredit[], sheetPath: string): LpcCredit[] {
  return credits.filter((c) => {
    const prefix = c.file.replace(/\/+$/, '');
    return sheetPath === prefix || sheetPath.startsWith(`${prefix}/`);
  });
}

/** The item's main recolour. Further colour slots (a hair tie) keep their drawn colours. */
function recolorOf(def: SheetDef): Recolor | undefined {
  const r = def.recolors;
  if (!r) return undefined;
  if (Array.isArray(r)) return r[0];
  if (typeof (r as Recolor).material === 'string') return r as Recolor;
  const first = Object.keys(r).sort()[0];
  return first ? (r as Record<string, Recolor>)[first] : undefined;
}

/** The colour slots of an item after the first, with their names. */
function extraSlots(def: SheetDef): [string, Recolor][] {
  const r = def.recolors;
  if (!r) return [];
  if (Array.isArray(r)) return r.slice(1).map((x, i) => [`recolors[${i + 1}]`, x]);
  if (typeof (r as Recolor).material === 'string') return [];
  return Object.keys(r)
    .sort()
    .slice(1)
    .map((k) => [k, (r as Record<string, Recolor>)[k]!]);
}

const lower = (colors: string[]) => colors.map((c) => c.toLowerCase());

/** The generator's animation files a sheet might have, by path under spritesheets/. */
const sheetFile = (path: string, name: string, variant: string | undefined) =>
  variant ? `${path}${name}/${variant}.png` : `${path}${name}.png`;

/** Every `${key}` choice of a definition: the distinct values it can be replaced with. */
function replacements(def: SheetDef): Record<string, string>[] {
  let combos: Record<string, string>[] = [{}];
  for (const [key, map] of Object.entries(def.replace_in_path ?? {})) {
    const values = [...new Set(Object.values(map))].sort();
    combos = combos.flatMap((c) => values.map((v) => ({ ...c, [key]: v })));
  }
  return combos;
}

const fill = (path: string, choice: Record<string, string>) =>
  path.replace(/\$\{(\w+)\}/g, (all, key: string) => choice[key] ?? all);

export async function importLpc(options: ImportOptions): Promise<ImportReport> {
  const { source, out, selection } = options;
  const defsRoot = join(source, 'sheet_definitions');
  const sheetsRoot = join(source, 'spritesheets');
  const items: Exclude<Selection['items'][number], string>[] =
    selection.items === 'all'
      ? (await listDefs(defsRoot)).map((def) => ({ def }))
      : selection.items.map((i) => (typeof i === 'string' ? { def: i } : i));

  const manifest: LpcManifest = {
    version: 2,
    source: {
      repository:
        options.repository ??
        'https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator',
      commit: options.commit,
    },
    frameSize: FRAME,
    palettes: {},
    materials: {},
    parts: {},
    credits: [],
  };
  const creditIndex = new Map<string, number>();
  const perFile = await fileCredits(source);
  const report: ImportReport = { parts: 0, sheets: 0, skipped: [] };
  const skipped: SkippedFile = { items: [], layers: [], noArt: {}, recolors: [] };
  /** Sheets to write, by the generator art they are made from. */
  const written = new Map<string, string>();
  const jobs: SheetJob[] = [];

  /**
   * Plans a sheet the first time its generator art is used. Body types the generator
   * draws with the same art (most heads, hair, weapons, tails and wings) share the file.
   */
  const once = (key: string, sheet: string, job: SheetJob) => {
    const done = written.get(key);
    if (done) return done;
    jobs.push(job);
    written.set(key, sheet);
    return sheet;
  };

  const addCredit = (c: LpcCredit): number => {
    const credit: LpcCredit = {
      file: c.file,
      notes: c.notes ?? '',
      authors: c.authors ?? [],
      licenses: c.licenses ?? [],
      urls: c.urls ?? [],
    };
    const key = JSON.stringify(credit);
    let i = creditIndex.get(key);
    if (i === undefined) {
      i = manifest.credits.push(credit) - 1;
      creditIndex.set(key, i);
    }
    return i;
  };

  const materialMeta = async (material: string) =>
    JSON.parse(
      await readFile(
        join(source, 'palette_definitions', material, `meta_${material}.json`),
        'utf8',
      ),
    ) as { base: string; default: string };

  const addMaterial = async (material: string) => {
    if (manifest.materials[material]) return;
    const meta = await materialMeta(material);
    const colors = await versionPalettes(material, meta.default);
    const ids: string[] = [];
    for (const [name, hex] of Object.entries(colors)) {
      manifest.palettes[`${material}.${name}`] = lower(hex);
      ids.push(`${material}.${name}`);
    }
    // The other palette versions (LPC Revised) too: a name the default version lacks keeps
    // its plain id, one it has in other colours is `<material>.<version>.<name>`, and one
    // in the same colours is not repeated.
    const dir = join(source, 'palette_definitions', material);
    for (const file of (await readdir(dir)).sort()) {
      const version = /^.+?_(\w+)\.json$/.exec(file)?.[1];
      if (!version || file.startsWith('meta_') || version === meta.default) continue;
      for (const [name, hex] of Object.entries(await versionPalettes(material, version))) {
        const plain = `${material}.${name}`;
        const same = manifest.palettes[plain]?.join() === lower(hex).join();
        if (same) continue;
        const id = manifest.palettes[plain] ? `${material}.${version}.${name}` : plain;
        manifest.palettes[id] = lower(hex);
        ids.push(id);
      }
    }
    manifest.materials[material] = { base: `${material}.${meta.base}`, palettes: ids };
  };

  /**
   * A face is drawn in two colours: the skin and the eyes. Its material is the pair
   * (`body+eye`), its palettes every pair, and a pair's colours are the two palettes one
   * after the other (the library puts them together), over a ramp of both base palettes.
   */
  const addPairMaterial = async (skin: string, eyes: string) => {
    const id = `${skin}+${eyes}`;
    if (manifest.materials[id]) return id;
    await addMaterial(skin);
    await addMaterial(eyes);
    const a = manifest.materials[skin]!;
    const b = manifest.materials[eyes]!;
    manifest.materials[id] = {
      base: `${a.base}+${b.base}`,
      palettes: a.palettes.flatMap((x) => b.palettes.map((y) => `${x}+${y}`)),
    };
    return id;
  };

  /** One palette version of a material (`ulpc`, `lpcr`). */
  const versionPalettes = async (material: string, version: string) =>
    JSON.parse(
      await readFile(
        join(source, 'palette_definitions', material, `${material}_${version}.json`),
        'utf8',
      ),
    ) as Record<string, string[]>;

  /** The colours an item's sheets are drawn in, when they are not its material's base. */
  const rampOf = async (r: Recolor): Promise<string[] | undefined> => {
    if (r.source?.length) return lower(r.source);
    if (!r.base || !r.material) return undefined;
    // `lpcr.orange` names a version; a bare `leather` is in the material's default version.
    const parts = r.base.split('.');
    const [version, name] =
      parts.length === 2 ? parts : [(await materialMeta(r.material)).default, r.base];
    const colors = (await versionPalettes(r.material, version!))[name!];
    if (!colors) throw new Error(`no ${r.material} palette ${r.base}`);
    return lower(colors);
  };

  /** Parts by body type and layer, for the parts files. */
  const byFile = new Map<string, Record<string, LpcPart>>();
  /** The definition each part was made from. */
  const defOf = new Map<string, string>();
  /** Layers already listed as left out. */
  const noted = new Set<string>();

  for (const item of items) {
    const def = JSON.parse(await readFile(join(defsRoot, item.def), 'utf8')) as SheetDef;
    const slot = slotOf(item.def, def.type_name);
    if (!slot) {
      const reason = `type ${def.type_name ?? '(none)'} has no slot`;
      report.skipped.push(`${item.def}: ${reason}`);
      skipped.items.push({ def: item.def, reason });
      continue;
    }
    const recolor = recolorOf(def);
    // Faces take an eye colour too: the second colour slot, in the `eye` material.
    const slots = def.recolors && !Array.isArray(def.recolors) ? def.recolors : undefined;
    const eyeSlot =
      def.type_name === 'expression' && slots && !('material' in slots)
        ? (Object.values(slots) as Recolor[]).find((r) => r.material === 'eye')
        : undefined;
    const material = eyeSlot && recolor?.material ? `${recolor.material}+eye` : recolor?.material;
    // Variant files name spaces with underscores (`light brown` is `light_brown.png`).
    const variants: (string | undefined)[] = material
      ? [undefined]
      : def.variants?.length
        ? (item.variants ?? def.variants.slice(0, selection.variants ?? def.variants.length)).map(
            (v) => v.replaceAll(' ', '_'),
          )
        : [undefined];
    const defId = basename(item.def, '.json');
    const choices = replacements(def);
    const layerKeys = Object.keys(def)
      .filter((k) => /^layer_\d+$/.test(k))
      .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)));

    // Colour slots after the first one that nothing recolours (faces' eyes aside).
    extraSlots(def).forEach(([name, r]) => {
      if (r === eyeSlot) return;
      skipped.recolors.push({
        def: item.def,
        slot: name,
        ...(r.material ? { material: r.material } : {}),
        reason:
          'only the first colour slot is recoloured; this one keeps the colours it is drawn in',
      });
    });
    /** Lists a layer left out once per item, body type and layer. */
    const note = (bodyType: string, layer: string, reason: string) => {
      const key = `${item.def}|${bodyType}|${layer}`;
      if (noted.has(key)) return;
      noted.add(key);
      skipped.layers.push({ def: item.def, bodyType, layer, reason });
    };

    const bodyTypes = selection.bodyTypes.filter((b) => item.bodyTypes?.includes(b) ?? true);
    for (const bodyType of bodyTypes) {
      if (!layerKeys.some((k) => typeof def[k as `layer_${number}`]![bodyType] === 'string')) {
        skipped.noArt[bodyType] = (skipped.noArt[bodyType] ?? 0) + 1;
        continue;
      }
      let made = 0;
      const dropped = new Set<string>();
      for (const variant of variants) {
        for (const choice of choices) {
          const layers: LpcPart['layers'] = [];
          const animations = new Set<string>();
          const credits = new Set<number>();
          const pick = Object.values(choice).join('.');
          const suffix = `${variant ? `.${variant}` : ''}${pick ? `.${pick}` : ''}`;
          const partId = `lpc.${bodyType}.${defId}${suffix}`;
          /**
           * Credits a generator sheet to the part: the item's credit lines that cover it, and
           * its CREDITS.csv row when that names an artist they do not. A sheet nothing
           * credits stops the import.
           */
          const credit = (rel: string) => {
            const credited = creditsFor(def.credits ?? [], rel);
            const row = perFile.get(rel);
            const named = new Set(credited.flatMap((c) => c.authors ?? []));
            if (row && row.authors.some((a) => !named.has(a))) credited.push(row);
            if (credited.length === 0) {
              throw new Error(`${item.def}: no credit line covers spritesheets/${rel}`);
            }
            credited.forEach((c) => credits.add(addCredit(c)));
          };
          const dir = `sheets/${bodyType}/${defId}${suffix}`;
          for (const key of layerKeys) {
            const layer = def[key as `layer_${number}`]!;
            const raw = layer[bodyType];
            if (typeof raw !== 'string') continue;
            if (layer.is_mask) {
              // The generator paints these in a flat colour and uses them to erase the body
              // (prosthesis legs and arms); drawn as art they would be solid magenta.
              note(bodyType, key, 'is a mask the generator uses to erase the body, not art');
              continue;
            }
            const path = fill(raw, choice);
            const z = typeof layer.zPos === 'number' ? layer.zPos : 100;
            if (layer.custom_animation) {
              const big = BIG_ANIMATIONS[String(layer.custom_animation)];
              if (!big) {
                dropped.add(String(layer.custom_animation));
                note(
                  bodyType,
                  key,
                  `custom animation ${String(layer.custom_animation)} is not one the preset plays`,
                );
                continue;
              }
              const rel = variant ? `${path}${variant}.png` : `${path.replace(/\/+$/, '')}.png`;
              const file = join(sheetsRoot, rel);
              if (!existsSync(file)) continue;
              credit(rel);
              const sheet = once(rel, `${dir}/${key}.png`, {
                kind: 'copy',
                out: `${dir}/${key}.png`,
                file,
              });
              layers.push({ z, sheet, frameSize: big.frameSize, animation: big.animation });
              animations.add(big.animation);
              continue;
            }
            const found: { file: string; row: number; rows: number }[] = [];
            for (const a of ANIMATIONS) {
              const rel = sheetFile(path, a.name, variant);
              const file = join(sheetsRoot, rel);
              if (!existsSync(file)) continue;
              credit(rel);
              found.push({ file, row: a.row, rows: a.rows });
              animations.add(a.name);
            }
            if (found.length === 0) {
              note(bodyType, key, `the generator names ${path} but the checkout has no such art`);
              continue;
            }
            const sheet = once(`${path}|${variant ?? ''}`, `${dir}/${key}.png`, {
              kind: 'universal',
              out: `${dir}/${key}.png`,
              from: found,
            });
            layers.push({ z, sheet });
            for (const name of EXTRA_ANIMATIONS) {
              const rel = sheetFile(path, name, variant);
              const file = join(sheetsRoot, rel);
              if (!existsSync(file)) continue;
              credit(rel);
              const extra = once(rel, `${dir}/${key}.${name}.png`, {
                kind: 'copy',
                out: `${dir}/${key}.${name}.png`,
                file,
              });
              layers.push({ z, sheet: extra, animation: name });
              animations.add(name);
            }
          }
          if (layers.length === 0) continue;
          if (animations.has('walk')) animations.add('stand');
          const ramps: string[][] = [];
          if (material) {
            if (eyeSlot && recolor?.material) {
              await addPairMaterial(recolor.material, 'eye');
              // Both colours are replaced, so the ramp is both: each drawn in its own
              // colours when it has some, else in its material's base palette.
              const base = (m: string) => manifest.palettes[manifest.materials[m]!.base]!;
              ramps.push(
                (await rampOf(recolor)) ?? base(recolor.material),
                (await rampOf(eyeSlot)) ?? base('eye'),
              );
            } else {
              await addMaterial(material);
              const ramp = recolor ? await rampOf(recolor) : undefined;
              if (ramp) ramps.push(ramp);
            }
          }
          const ramp = ramps.length > 0 ? ramps.flat() : undefined;
          const use = useOf(slot);
          const part: LpcPart = {
            name: `${def.name}${variant ? ` (${variant})` : ''}${pick ? ` (${pick})` : ''}`,
            ...(use ? { use } : {}),
            slot,
            bodyType,
            material,
            ...(ramp ? { ramp } : {}),
            variant,
            layers: layers.sort((a, b) => a.z - b.z),
            animations: [...animations].sort(),
            credits: [...credits].sort((a, b) => a - b),
          };
          manifest.parts[partId] = part;
          defOf.set(partId, item.def);
          const file = `${bodyType}/${slot}`;
          (byFile.get(file) ?? byFile.set(file, {}).get(file)!)[partId] = part;
          report.parts++;
          made++;
        }
      }
      if (made === 0) {
        const first = layerKeys.map((k) => def[k as `layer_${number}`]![bodyType]).find(Boolean);
        const reason =
          dropped.size > 0
            ? `its art is only for animations the preset does not play (${[...dropped].join(', ')})`
            : `the generator names sheets for it (${String(first)}) but the checkout has none`;
        report.skipped.push(`${item.def} (${bodyType}): ${reason}`);
        skipped.items.push({ def: item.def, bodyType, reason });
      }
    }
  }

  // A weapon that attacks with an animation its body type's body has no art for would be
  // drawn alone while the body vanishes: the muscular body has no shooting art, so it is
  // offered no bow. Such weapons are listed, not imported.
  for (const [key, parts] of byFile) {
    const [bodyType, slot] = key.split('/') as [string, string];
    if (slot !== 'weapon_main' && slot !== 'weapon_off') continue;
    const body = manifest.parts[`lpc.${bodyType}.body`];
    if (!body) continue;
    for (const [id, part] of Object.entries(parts)) {
      const missing = ATTACK_ANIMATIONS.filter(
        (a) => part.animations.includes(a) && !body.animations.includes(a),
      );
      if (missing.length === 0) continue;
      delete parts[id];
      delete manifest.parts[id];
      report.parts--;
      const def = defOf.get(id)!;
      if (!skipped.items.some((i) => i.def === def && i.bodyType === bodyType)) {
        const reason = `the ${bodyType} body has no ${missing.join(' or ')} art, so a character holding it would vanish while attacking`;
        report.skipped.push(`${def} (${bodyType}): ${reason}`);
        skipped.items.push({ def, bodyType, reason });
      }
    }
    if (Object.keys(parts).length === 0) byFile.delete(key);
  }

  report.sheets = jobs.length;
  // Everything is planned and every sheet has its credit: only now is the old art replaced,
  // so an import that stops (a sheet without a credit) leaves the folder as it was.
  await rm(join(out, 'sheets'), { recursive: true, force: true });
  await rm(join(out, 'parts'), { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await writeSheets(out, jobs, options.threads ?? 1);

  // The index, and the parts files it lists: one per body type and layer.
  const index: LpcManifest = { ...manifest, parts: {}, credits: [], bodyTypes: {} };
  for (const [key, parts] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    const [bodyType, slot] = key.split('/') as [string, string];
    const local = new Map<number, number>();
    const credits: LpcCredit[] = [];
    const animationSets: string[][] = [];
    const file: LpcPartsFile = { version: 2, bodyType, slot, animationSets, parts: {}, credits };
    for (const [id, part] of Object.entries(parts).sort(([a], [b]) => a.localeCompare(b))) {
      file.parts[id] = packLpcPart(
        {
          ...part,
          credits: part.credits.map((g) => {
            let i = local.get(g);
            if (i === undefined) {
              i = credits.push(manifest.credits[g]!) - 1;
              local.set(g, i);
            }
            return i;
          }),
        },
        animationSets,
      );
    }
    const path = `parts/${bodyType}/${slot}.json`;
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), JSON.stringify(file));
    const body = (index.bodyTypes![bodyType] ??= {
      ...(NPC_ONLY_BODY_TYPES.includes(bodyType) ? { npcOnly: true } : {}),
      slots: {},
    });
    body.slots[slot] = { file: path, parts: Object.keys(parts).length };
  }
  // Each part's picture for item icons: its front-most plain sheet, by body type.
  const icons = new Map<string, Record<string, string>>();
  for (const [id, part] of Object.entries(manifest.parts)) {
    const plain = part.layers.filter((l) => !l.animation && !l.frameSize);
    const sheet = plain.sort((a, b) => b.z - a.z)[0]?.sheet;
    if (sheet)
      (icons.get(part.bodyType) ?? icons.set(part.bodyType, {}).get(part.bodyType)!)[id] = sheet;
  }
  for (const [bodyType, list] of icons) {
    await writeFile(join(out, 'parts', bodyType, 'icons.json'), JSON.stringify(list));
  }
  await writeFile(join(out, 'manifest.json'), `${JSON.stringify(index)}\n`);
  await writeFile(join(out, 'skipped.json'), `${JSON.stringify(skipped, null, 1)}\n`);
  await writeFile(join(out, 'CREDITS.md'), creditsMarkdown(manifest));
  return report;
}

/** Every part with its artists, licenses and sources, as the licenses require. */
export function creditsMarkdown(m: LpcManifest): string {
  const lines = [
    '# LPC art credits',
    '',
    `Imported from ${m.source.repository} at commit \`${m.source.commit}\` by`,
    '`tools/lpc/import.ts`. Each part lists the artists of the sheets it was built from. The',
    'art is licensed under the licenses named for each part (CC-BY-SA 3.0, GPL 3.0, OGA-BY 3.0',
    'or CC0); changed art stays under the same license. Do not edit this file by hand.',
    '',
  ];
  for (const [id, part] of Object.entries(m.parts).sort(([a], [b]) => a.localeCompare(b))) {
    lines.push(`## ${part.name}, ${part.bodyType} (\`${id}\`)`, '');
    for (const i of part.credits) {
      const c = m.credits[i]!;
      lines.push(`- **${c.authors.join(', ') || 'Unknown'}** (${c.licenses.join(', ')})`);
      if (c.notes) lines.push(`  - ${c.notes}`);
      for (const u of c.urls) lines.push(`  - ${u}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
