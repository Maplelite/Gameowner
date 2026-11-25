import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildSheet,
  makeVariant,
  writePng,
  type Built,
  type SheetEntry,
  type SheetSpec,
  type VariantSpec,
} from './build.js';
import { readRecipes, recipeSpecs } from './recipe.js';

interface PackFile {
  title?: string;
  name?: string;
  url?: string;
  authors?: string[];
  artist?: string;
  licenses?: string[];
  licence?: string;
}

/** The credit line of a pack folder under `assets`, from its pack.json (its title; else the recipe's `note`). */
export function credit(assets: string, pack: string, note?: string): string {
  const p = join(assets, pack, 'pack.json');
  const j: PackFile = existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as PackFile) : {};
  const authors = j.authors?.join(', ') ?? j.artist ?? 'see the pack';
  const licences = j.licenses?.join(', ') ?? j.licence ?? 'see the pack';
  return `**${j.title ?? j.name ?? note ?? pack}**: ${authors} (${licences}) ${j.url ?? ''}`.trim();
}

export interface BuildOptions {
  /** The art packs folder (`assets`). */
  assets: string;
  /** The sheet folder (`lpc-monsters`) holding monsters.json and CREDITS.md. */
  out: string;
  /** The built-in sheets of specs.ts. */
  sheets: SheetSpec[];
  variants: VariantSpec[];
  /** The folder of JSON recipes (`game/monsters`). */
  recipes: string;
}

/** Builds every sheet and writes the images, monsters.json and CREDITS.md. */
export function buildMonsters(o: BuildOptions): { sheets: number; images: number } {
  const sheets = [...o.sheets];
  const variants = [...o.variants];
  const jsonPath = join(o.out, 'monsters.json');
  const all = JSON.parse(readFileSync(jsonPath, 'utf8')) as Record<string, SheetEntry>;
  // The three sheets copied whole from the LPC monsters pack stay, with their images.
  const kept = ['slime', 'bat', 'eyeball'];
  const own = new Set([...sheets.map((s) => s.key), ...variants.map((v) => v.key), ...kept]);
  // The image names a key writes: a recipe must not take one that another sheet has.
  const taken = new Set<string>();
  for (const k of kept) {
    const e = all[k]!;
    taken.add(e.image);
    if (e.death) taken.add(e.death.image);
  }
  for (const k of own) {
    taken.add(`${k}.png`);
    taken.add(`${k}-death.png`);
  }
  for (const r of readRecipes(o.recipes)) {
    const made = recipeSpecs(r, o.assets);
    for (const k of [...made.sheets, ...made.variants].map((s) => s.key)) {
      if (own.has(k) || taken.has(`${k}.png`) || taken.has(`${k}-death.png`)) {
        throw new Error(`monster recipe ${r.key}: the name "${k}" is already used`);
      }
      own.add(k);
      taken.add(`${k}.png`);
      taken.add(`${k}-death.png`);
    }
    sheets.push(...made.sheets);
    variants.push(...made.variants);
  }
  const notes = new Map<string, string>();
  for (const s of sheets) if (s.note !== undefined) notes.set(s.key, s.note);
  for (const v of variants)
    if (!notes.has(v.key) && notes.has(v.from)) notes.set(v.key, notes.get(v.from)!);
  const built = new Map<string, Built>();
  for (const spec of sheets) built.set(spec.key, buildSheet(spec, o.assets));
  for (const v of variants) {
    const base = built.get(v.from);
    if (!base) throw new Error(`${v.key}: no sheet ${v.from}`);
    built.set(v.key, makeVariant(base, v, v.mix ? built.get(v.mix.with) : undefined));
  }

  // The kept sheets stay; every other entry is rebuilt.
  const json: Record<string, SheetEntry> = {};
  for (const k of kept) json[k] = all[k]!;
  const credits: string[] = [];
  const written = new Set<string>();
  for (const [key, b] of built) {
    json[key] = b.entry;
    for (const [name, png] of b.files) {
      if (written.has(name)) continue;
      written.add(name);
      writePng(join(o.out, name), png);
    }
    credits.push(
      `- \`${[...b.files.keys()].join('`, `')}\`: ${b.packs.map((p) => credit(o.assets, p, notes.get(key))).join('; ')}`,
    );
  }
  writeFileSync(jsonPath, `${JSON.stringify(json, null, 2)}\n`);

  const creditsPath = join(o.out, 'CREDITS.md');
  const start = '<!-- repacked monsters: written by pnpm monsters:build -->';
  const text = readFileSync(creditsPath, 'utf8').split(start)[0]!.trimEnd();
  writeFileSync(
    creditsPath,
    `${text}\n\n${start}\n\n## Repacked monster sheets (O2, O3)\n\nCut from the credited packs in \`assets/monster-packs\` and \`assets/lpc-packs\` by \`tools/monsters\`: frames padded to squares, one row a direction, a facing mirrored where the art has one side, a plain background keyed out, and recolours. The art keeps its licenses. Bigger drawings (a boss drawn 2x) share their source's image.\n\n${[...new Set(credits)].join('\n')}\n`,
  );
  return { sheets: built.size, images: written.size };
}
