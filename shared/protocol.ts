import type { TerrainSegment } from './terrain';

export type JobId = 'beginner' | 'warrior' | 'magician' | 'bowman' | 'thief' | 'pirate';
export type StatKey = 'str' | 'dex' | 'int' | 'luk';
export type PotionId = 'red' | 'blue' | 'orange';
export type MobKind =
  | 'snail'
  | 'blueSnail'
  | 'shroom'
  | 'redSnail'
  | 'stump'
  | 'slime'
  | 'pig'
  | 'orangeMushroom'
  | 'ribbonPig'
  | 'darkStump'
  | 'bubbling'
  | 'stirge'
  | 'greenMushroom'
  | 'wildBoar'
  | 'fireBoar';
export type Theme = 'town' | 'meadow' | 'forest' | 'rocky';
export type Anim = 'idle' | 'run' | 'jump' | 'attack' | 'hurt';

export interface Stats {
  str: number;
  dex: number;
  int: number;
  luk: number;
}

export interface Potions {
  red: number;
  blue: number;
  orange: number;
}

/** Rectangle that the camera and physics stay inside. */
export interface MapBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Portal {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  to: string;
  spawnX: number;
  spawnY: number;
}

export interface Npc {
  id: string;
  name: string;
  x: number;
  y: number;
  kind: 'shop';
}

export interface MapInfo {
  id: string;
  name: string;
  width: number;
  height: number;
  theme: Theme;
  bounds: MapBounds;
}

export interface PlayerState {
  id: string;
  name: string;
  job: JobId;
  x: number;
  y: number;
  facing: -1 | 1;
  anim: Anim;
  atk: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  level: number;
  exp: number;
  expNext: number;
  mesos: number;
  stats: Stats;
  ap: number;
  sp: number;
  skills: Record<string, number>;
  skill: string | null;
  potions: Potions;
  /** Inventory: item id to stack count. */
  items: Record<string, number>;
  /** Item id of the equipped weapon, or null. */
  equipped: string | null;
  weaponAtk: number;
  magicAtk: number;
  dmgMin: number;
  dmgMax: number;
}

export interface MobState {
  id: string;
  kind: MobKind;
  x: number;
  y: number;
  facing: -1 | 1;
  hp: number;
  maxHp: number;
  hurt: number;
}

export interface ProjState {
  id: string;
  kind: 'arrow' | 'bolt' | 'star' | 'bullet';
  x: number;
  y: number;
  dir: -1 | 1;
}

/** An item lying on the ground, waiting to be picked up. */
export interface DropState {
  id: string;
  item: string;
  x: number;
  y: number;
}

export interface FloatText {
  id: number;
  x: number;
  y: number;
  text: string;
  color: string;
  big?: boolean;
}

export type ServerMsg =
  | {
      t: 'welcome';
      youId: string;
      player: PlayerState;
      map: MapInfo;
      surfaces: TerrainSegment[];
      portals: Portal[];
      npcs: Npc[];
    }
  | { t: 'map'; map: MapInfo; surfaces: TerrainSegment[]; portals: Portal[]; npcs: Npc[] }
  | {
      t: 'snap';
      time: number;
      players: PlayerState[];
      mobs: MobState[];
      projs: ProjState[];
      drops: DropState[];
      texts: FloatText[];
    }
  | { t: 'chat'; from: string; job: JobId; text: string }
  | { t: 'sys'; text: string }
  | { t: 'toast'; text: string; kind: 'levelup' | 'info' | 'warn' }
  | { t: 'denied'; text: string };

export type ClientMsg =
  | { t: 'join'; name: string; job: JobId }
  | { t: 'input'; l: boolean; r: boolean; u: boolean; d: boolean; j: boolean; a: boolean }
  | { t: 'chat'; text: string }
  | { t: 'alloc'; stat: StatKey }
  | { t: 'skill'; id: string }
  | { t: 'select'; id: string | null }
  | { t: 'advance'; job: JobId }
  | { t: 'equip'; item: string }
  | { t: 'buy'; item: PotionId }
  | { t: 'use'; item: PotionId };
