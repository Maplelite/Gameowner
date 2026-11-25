import { defineModule } from '@mmorpg/sdk';

export default defineModule({
  manifest: { id: 'beta', version: '1.0.0', layer: 'gameplay', requires: { alpha: '^1.0.0' } },
});

// Prose that names another module's table is not a use of it.
export const hint = 'Too many alpha_things in one place.';
