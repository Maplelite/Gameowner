import type { KeyAction } from '@mmorpg/client-core';

/**
 * Two actions only a button usually does (B5.9g): open the menu and open the settings
 * window. They have no key by default, so the keys list shows them for a player who wants
 * one; the controller's Start and Back hold them.
 */
export const PAD_MENU_ACTIONS: readonly KeyAction[] = [
  {
    id: 'menu',
    label: 'core.settings.action.menu',
    group: 'core.settings.group.game',
    keys: [],
  },
  {
    id: 'settings',
    label: 'core.settings.action.settings',
    group: 'core.settings.group.game',
    keys: [],
  },
];
