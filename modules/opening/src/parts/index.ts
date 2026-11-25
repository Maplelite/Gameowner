import type { Part } from '../write.js';
import { catFolk } from './cat-folk.js';
import { candlemere } from './candlemere.js';
import { factionLine } from './faction-line.js';
import { factions } from './factions.js';
import { foundations } from './foundations.js';
import { islandFields } from './island-fields.js';
import { islandItems } from './island-items.js';
import { islandStory } from './island-story.js';
import { jobsBase } from './jobs-base.js';
import { orchardHeart } from './orchard-heart.js';
import { saffronLanding } from './saffron-landing.js';
import { tidewick } from './tidewick.js';
import { trials } from './trials.js';
import { hotTime } from './hot-time.js';
import { titles } from './titles.js';
import { seasonPass } from './season-pass.js';
import { cashShop } from './cash-shop.js';
import { pets } from './pets.js';
import { shore } from './shore.js';
import { materials } from './materials.js';
import { world } from './world.js';
import { gear } from './gear.js';
import { mainStory } from './main-story.js';
import { travel } from './travel.js';

/**
 * The parts of the game in the order they are written. Each block adds its own file and one
 * line here, and never rewrites another block's file (docs/game/opening.md, part 3).
 */

export const PARTS: readonly Part[] = [
  foundations,
  islandItems,
  tidewick,
  jobsBase,
  islandFields,
  islandStory,
  factions,
  orchardHeart,
  trials,
  factionLine,
  candlemere,
  saffronLanding,
  catFolk,
  hotTime,
  titles,
  seasonPass,
  materials,
  world,
  gear,
  mainStory,
  travel,
  cashShop,
  pets,
  shore,
];
