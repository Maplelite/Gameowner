import { testServer } from '../../../../tests/support/server.js';
import { atlasModule, towns } from './atlas.js';

/**
 * Started by first-start.test.ts: a new game's first start killed part way through its
 * seed, as a redeploy's kill or running out of memory does. Nothing is undone here: the
 * process is gone after its first draft.
 */

const ts = testServer(
  [
    atlasModule(async (ctx) => {
      await ctx.content.saveDraft(towns, { id: 1, name: 'Half-built' }, { author: 'seed' });
      process.kill(process.pid, 'SIGKILL');
      await new Promise(() => undefined);
    }),
  ],
  { seedEmpty: true },
);
await ts.server.start();
