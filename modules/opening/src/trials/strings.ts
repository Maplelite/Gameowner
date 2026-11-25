import { MAPS } from '../ids.js';
import { foeStrings } from './foes.js';
import { kitStrings } from './kit.js';
import { offerStrings } from './offer.js';

/** Game text of the Orchard Heart and the level-10 trials (plain, short English). */
export function trialStrings(): Record<string, string> {
  return {
    ...kitStrings(),
    ...foeStrings(),
    ...offerStrings(),
    'opening.map.orchard_heart': 'The Orchard Heart',
    'opening.map.trial_pier': 'The Pier Gate',
    'opening.map.trial_cellar': 'The Rat Cellar',
    'opening.map.trial_loft': 'The Star Lamp Loft',
    'opening.map.trial_dunes': 'The Fish Rack Dunes',
    'opening.map.trial_yard': 'The Shrine Yard',
    'opening.region.clearing': 'The Clearing',
    'opening.region.gate': 'The Gate',
    'opening.region.hatch': 'The Hatch',
    'opening.region.lamp': 'A Lamp',
    'opening.region.rack': 'A Rack',
    'opening.region.flame': 'The Flame',
    'opening.dungeon.heart': 'The Orchard Heart',
    'opening.dungeon.trial.tollbearer': 'Trial: the Pier Gate',
    'opening.dungeon.trial.whetborn': 'Trial: the Rat Cellar',
    'opening.dungeon.trial.sparkbound': 'Trial: the Star Lamps',
    'opening.dungeon.trial.tracer': 'Trial: the Fish Racks',
    'opening.dungeon.trial.longhand': 'Trial: the Shrine Flame',
    [`opening.trial.door.${MAPS.trialTollbearer}`]: 'The Pier Gate trial',
    [`opening.trial.door.${MAPS.trialWhetborn}`]: 'The Rat Cellar trial',
    [`opening.trial.door.${MAPS.trialSparkbound}`]: 'The Star Lamp Loft trial',
    [`opening.trial.door.${MAPS.trialTracer}`]: 'The Fish Rack Dunes trial',
    [`opening.trial.door.${MAPS.trialLonghand}`]: 'The Shrine Yard trial',
    'opening.trial.way_out': 'Leave the trial',
    'opening.trial.relight': 'Light the lamp',
    'opening.trial.open_crate': 'Open the crate',
    'opening.trial.hatch': 'The hatch',
    'opening.trial.tollbearer.win':
      'The gate stands. Corwin nods from the shore: you hold the line. You are a Tollbearer.',
    'opening.trial.sparkbound.win':
      'All five lamps burn. The stars come out for you. You are a Sparkbound.',
    'opening.trial.tracer.win': 'The racks are safe and the gulls are gone. You are a Tracer.',
    'opening.trial.whetborn.win':
      'The bell is back. A quick hand and a quiet step: you are a Whetborn.',
    'opening.trial.longhand.win': 'The flame is bright and the yard is quiet. You are a Longhand.',
    'opening.trial.whetborn.found': "That is Mags's bell! Now to the hatch.",
    'opening.trial.whetborn.dust': 'Only dust and a dead moth.',
    'opening.trial.whetborn.need_bell': 'You will not leave without the bell.',
    'opening.heart.green':
      'The grey dust settles. The bark warms, and green runs back up the trees.',
    'opening.heart.sneeze': 'Somewhere behind you, Kichi sniffs the ash and sneezes.',
    'opening.npc.sleeping_hollowbough': 'Hollowbough',
    'opening.npc.sleeping_hollowbough.hi':
      'The old tree is asleep. Green leaves rustle on its head.',
  };
}
