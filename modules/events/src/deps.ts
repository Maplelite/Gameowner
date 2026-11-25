import type { ModuleContext } from '@mmorpg/sdk';
import type { WorldApi } from '@mmorpg/module-core-world';
import type { CharactersApi } from '@mmorpg/module-characters';
import type { EventsService } from './service.js';

/** What the command groups need from the module around them. */
export interface CommandDeps {
  ctx: ModuleContext;
  service: EventsService;
  world(): WorldApi;
  characters(): CharactersApi;
}
