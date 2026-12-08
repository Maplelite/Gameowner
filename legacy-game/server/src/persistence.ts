import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JobId, Potions, Stats } from '../../shared/protocol';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(here, '../../data');
const DATA_FILE = path.join(DATA_DIR, 'characters.json');

export interface SavedChar {
  name: string;
  job: JobId;
  level: number;
  exp: number;
  mesos: number;
  mapId: string;
  x: number;
  y: number;
  stats: Stats;
  ap: number;
  sp: number;
  skills: Record<string, number>;
  potions: Potions;
  items?: Record<string, number>;
  equipped?: string | null;
  skill: string | null;
}

export function loadCharacters(): Record<string, SavedChar> {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, SavedChar>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveCharacters(data: Record<string, SavedChar>): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    console.error('[persist] failed to save characters', err);
  }
}
