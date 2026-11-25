import { ERROR_STRINGS } from './errors.js';

/** The English of what the scroll window shows, registered by the server so a game can translate it. */
export const ENHANCEMENT_STRINGS: Record<string, string> = {
  ...ERROR_STRINGS,
  // The scroll smith's button in an NPC's dialogue box.
  'enhancement.role.enhancement': 'Scrolls',
  'enhancement.ui.title': 'Scrolls',
  'enhancement.ui.close': 'Close',
  'enhancement.ui.hint':
    'Pick a scroll, then a piece of gear, or drag them here from your bag. Helpers can be added.',
  'enhancement.ui.scroll': 'Scroll',
  'enhancement.ui.gear': 'Gear',
  'enhancement.ui.helpers': 'Helpers',
  'enhancement.ui.pick_scroll': 'Pick a scroll',
  'enhancement.ui.pick_gear': 'Pick gear',
  'enhancement.ui.none': 'Nothing in your bag fits.',
  'enhancement.ui.use': 'Use scroll',
  'enhancement.ui.use_restore': 'Use restoring scroll',
  'enhancement.ui.use_reset': 'Use reset scroll',
  'enhancement.ui.clear': 'Clear',
  'enhancement.ui.success': 'Success: {percent}%',
  'enhancement.ui.fail': 'Failure: {percent}%',
  'enhancement.ui.gain': 'Adds {gain} {stat}',
  'enhancement.ui.level': 'Level +{level}',
  'enhancement.ui.slots': 'Slots left: {slots}',
  'enhancement.ui.cost_never': 'This scroll cannot fail.',
  'enhancement.ui.cost_none': 'If it fails, nothing is lost.',
  'enhancement.ui.cost_slot': 'If it fails, one slot is used up.',
  'enhancement.ui.cost_destroy':
    'If it fails, there is a {percent}% chance the gear is destroyed ({lose}% overall).',
  'enhancement.ui.cost_destroy_slot':
    'If it fails, one slot is used up, and there is a {percent}% chance the gear is destroyed ({lose}% overall).',
  'enhancement.ui.spent': 'The scroll and any helpers are used up either way.',
  'enhancement.ui.restore_odds': 'Gives one slot back, {percent}% of the time (up to {original}).',
  'enhancement.ui.reset_odds': 'Takes every scroll off and gives all {original} slots back.',
  'enhancement.ui.tooltip_level': 'Scrolls: +{level}',
  'enhancement.ui.tooltip_bonus': '{stat} +{value} from scrolls',
  'enhancement.result.success': 'It worked! {gear} gains {gain} {stat}.',
  'enhancement.result.fail': 'It failed. {gear} is unchanged.',
  'enhancement.result.fail_slot': 'It failed. {gear} lost a slot.',
  'enhancement.result.destroyed': 'It failed, and {gear} is destroyed.',
  'enhancement.result.restored': 'A slot is back on {gear}.',
  'enhancement.result.restore-failed': 'The scroll did not work. {gear} is unchanged.',
  'enhancement.result.reset': '{gear} is clean again, with all its slots.',
};
