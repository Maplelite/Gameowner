import * as THREE from 'three';
import { namesSavedLook, readLook } from './saved-looks.js';
import type { GameClient } from '@mmorpg/client-core';
import type { Direction, Look, PaperdollLibrary, SheetDef } from '@mmorpg/render-core';
import { type MobLook } from '@mmorpg/shared';
import { MOB_RANKS, mobInfo, type MobRank } from '@mmorpg/module-mobs/client';
import { summonInfo } from '@mmorpg/module-summons/client';
import { fitLook } from './looks.js';

/**
 * What the client knows of a monster or a summon on screen (mobs' `mobs.info`, summons'
 * `summons.info`, B5.9b).
 */
export interface MonsterInfo {
  kind: 'monster' | 'summon';
  /** Its `mobs.mob` or `summons.summon` id. */
  mob: number;
  /** A summon's owner's entity; 0 for a monster or a summon left alone. */
  owner: number;
  /** Its name's string key. */
  name: string;
  level: number;
  look: MobLook;
  /** The look as the server wrote it (`look:<key>` stays, to be read again). */
  text: string;
  rank: MobRank;
  radius: number;
  hp: number;
  maxHp: number;
  /** Its name tag's text, once worked out. */
  tag?: string;
  /** Sweeps in a row it was not in the snapshot: it is forgotten after a few. */
  missed: number;
}

/** Sweeps an entry may miss the snapshot before it is forgotten (about three seconds). */
export const MISSED_SWEEPS = 3;

/** A monster sheet as `monsters.json` writes it (images named, not loaded). */
interface SheetData {
  image: string;
  width: number;
  height: number;
  frame: number;
  foot?: number;
  size?: number;
  rows: Record<Direction, number>;
  animations: SheetDef['animations'];
  death?: {
    image: string;
    width: number;
    height: number;
    frame: number;
    columns: number;
    frames: number;
    frameMs: number;
    foot?: number;
    size?: number;
  };
}

const MONSTERS = `${import.meta.env.BASE_URL}assets/lpc-monsters/`;

/**
 * The LPC monster sheets the client draws whole (`sheet:<name>` looks): `monsters.json` and
 * its images, loaded once. A sheet whose image does not load is left out (its monsters get a
 * stand-in).
 */
export async function loadMonsterSheets(): Promise<Map<string, SheetDef>> {
  const out = new Map<string, SheetDef>();
  let data: Record<string, SheetData>;
  try {
    const res = await fetch(`${MONSTERS}monsters.json`);
    if (!res.ok) return out;
    data = (await res.json()) as Record<string, SheetData>;
  } catch {
    return out;
  }
  const loader = new THREE.TextureLoader();
  // A recolour or a bigger drawing shares its source's image: each image loads once, and only
  // when a monster first draws it (about 150 images would otherwise all decode at start-up).
  const images = new Map<string, THREE.Texture>();
  const image = (name: string) => {
    let t = images.get(name);
    if (!t) {
      t = loader.load(`${MONSTERS}${name}`);
      images.set(name, t);
    }
    return t;
  };
  for (const [name, d] of Object.entries(data)) {
    const death = d.death;
    out.set(name, {
      get texture() {
        return image(d.image);
      },
      width: d.width,
      height: d.height,
      frame: d.frame,
      rows: d.rows,
      animations: d.animations,
      ...(d.foot === undefined ? {} : { foot: d.foot }),
      ...(d.size === undefined ? {} : { size: d.size }),
      ...(death
        ? {
            death: {
              ...death,
              get texture() {
                return image(death.image);
              },
            },
          }
        : {}),
    });
  }
  return out;
}

/** How a monster is drawn: a paper doll, a whole sheet, or a stand-in (none or unknown). */
export type MonsterBody = { look: Look } | { sheet: SheetDef } | { standIn: true };

/**
 * What draws a monster's or an NPC's look (B5.9b, B6.6): its LPC sheet, or its paper doll
 * with the parts the art has; undefined while its sheets (`sheets` undefined) or the
 * paper-doll parts (`library` undefined) load; a stand-in when it names nothing the art has.
 */
export function bodyOfLook(
  look: MobLook,
  sheets: Map<string, SheetDef> | undefined,
  library: PaperdollLibrary | undefined,
): MonsterBody | undefined {
  if (look.kind === 'sheet') {
    if (!sheets) return undefined;
    const sheet = sheets.get(look.sheet);
    return sheet ? { sheet } : { standIn: true };
  }
  if (look.kind === 'paperdoll') {
    if (!library) return undefined;
    const fitted = fitLook(look.layers, library);
    if (fitted) return { look: fitted };
  }
  return { standIn: true };
}

/** How high a body of this look reaches above its feet, in pixels (bars and markers go above). */
export function heightOfLook(look: MobLook, sheets: Map<string, SheetDef> | undefined): number {
  if (look.kind === 'sheet') {
    const sheet = sheets?.get(look.sheet);
    if (sheet) return (sheet.size ?? sheet.frame) - (sheet.foot ?? 0) + 4;
  }
  // A paper doll: LPC bodies stand about 60 pixels tall in 64-pixel frames.
  return 64;
}

/**
 * Which monster or summon each entity is (B5.9b): mobs' `mobs.info` and summons'
 * `summons.info`, heard on the newest connection; hits and heals move its HP. An entity
 * that stays out of the snapshot is forgotten (`sweep`); the server tells it again when it
 * comes back into view. The look is turned into what draws it.
 */
export class MonsterBook {
  private readonly info = new Map<number, MonsterInfo>();
  private readonly stops: (() => void)[] = [];
  private client: GameClient | undefined;
  /** Called when an entity's look arrives or changes, so it is drawn again. */
  onLook: (entity: number) => void = () => {};

  constructor(
    /** The sheets, once loaded; undefined while loading. */
    private readonly sheets: () => Map<string, SheetDef> | undefined,
  ) {}

  attach(client: GameClient): void {
    this.detach();
    this.client = client;
    this.stops.push(
      client.on(mobInfo, (m) => {
        if (this.client !== client) return;
        this.learn(m.entity, {
          kind: 'monster',
          mob: m.mob,
          owner: 0,
          name: m.name,
          level: m.level,
          look: m.look,
          rank: MOB_RANKS[m.rank] ?? 'normal',
          radius: m.radius,
          hp: m.hp,
          maxHp: m.maxHp,
        });
      }),
      client.on(summonInfo, (m) => {
        if (this.client !== client) return;
        this.learn(m.entity, {
          kind: 'summon',
          mob: m.summon,
          owner: m.owner,
          name: m.name,
          level: m.level,
          look: m.look,
          rank: 'normal',
          radius: m.radius,
          hp: m.hp,
          maxHp: m.maxHp,
        });
      }),
    );
  }

  private learn(
    entity: number,
    m: Omit<MonsterInfo, 'look' | 'text' | 'tag' | 'missed'> & { look: string },
  ): void {
    const was = this.info.get(entity);
    this.info.set(entity, {
      ...m,
      look: readLook(m.look),
      text: m.look,
      missed: 0,
    });
    if (!was || was.mob !== m.mob || was.kind !== m.kind) this.onLook(entity);
  }

  /**
   * The saved looks changed: every look that names one is read again. Returns the entities
   * whose body should be drawn again.
   */
  rereadSavedLooks(): number[] {
    const out: number[] = [];
    for (const [entity, i] of this.info) {
      if (!namesSavedLook(i.text)) continue;
      i.look = readLook(i.text);
      out.push(entity);
    }
    return out;
  }

  detach(): void {
    for (const stop of this.stops.splice(0)) stop();
    this.client = undefined;
  }

  get(entity: number): MonsterInfo | undefined {
    return this.info.get(entity);
  }

  /** A hit or a heal said the monster's HP (`combat.hit`, `combat.healed`). */
  setHp(entity: number, hp: number, maxHp: number): void {
    const i = this.info.get(entity);
    if (!i) return;
    i.hp = hp;
    i.maxHp = maxHp;
  }

  /**
   * What draws the entity: undefined when it is no monster, or while its sheets or the
   * paper-doll parts load (it waits); a stand-in when its look names nothing the art has.
   */
  body(entity: number, library: PaperdollLibrary | undefined): MonsterBody | undefined {
    const i = this.info.get(entity);
    return i && bodyOfLook(i.look, this.sheets(), library);
  }

  /** How high a monster's body reaches above its feet, in pixels: its HP bar goes above. */
  height(entity: number): number {
    const i = this.info.get(entity);
    return i ? heightOfLook(i.look, this.sheets()) : 64;
  }

  forget(entity: number): void {
    this.info.delete(entity);
  }

  clear(): void {
    this.info.clear();
  }

  get size(): number {
    return this.info.size;
  }

  /** Each known monster and summon, with no iterator (called every frame). */
  forEach(fn: (info: MonsterInfo, entity: number) => void): void {
    this.info.forEach(fn);
  }

  /**
   * Forgets what stayed out of the snapshot for `MISSED_SWEEPS` sweeps in a row: a
   * monster killed or gone out of view before it was drawn (entity ids are never reused,
   * so nothing else would ever remove it).
   */
  sweep(present: (entity: number) => boolean): void {
    this.present = present;
    if (this.info.size > 0) this.info.forEach(this.sweepOne);
  }

  private present: (entity: number) => boolean = () => true;

  private readonly sweepOne = (i: MonsterInfo, entity: number): void => {
    if (this.present(entity)) i.missed = 0;
    else if (++i.missed >= MISSED_SWEEPS) this.info.delete(entity);
  };
}
