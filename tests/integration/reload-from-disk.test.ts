import { mkdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverModules, loadEnabledModules } from '@mmorpg/core';
import { resetDatabase } from '../support/db.js';
import { testServer } from '../support/server.js';

const dir = resolve(import.meta.dirname, '../.tmp/disk-modules');
const moduleDir = resolve(dir, 'hello');

const source = (greeting: string) => `
import { defineModule, z } from '@mmorpg/sdk';
export default defineModule({
  manifest: { id: 'hello', version: '1.0.0', layer: 'gameplay' },
  register(ctx) {
    ctx.commands.register({ name: 'hello', description: 'greets', params: z.object({}), run: () => '${greeting}' });
  },
});
`;

beforeAll(async () => {
  await resetDatabase();
  await mkdir(resolve(moduleDir, 'src'), { recursive: true });
  await writeFile(
    resolve(moduleDir, 'package.json'),
    JSON.stringify({
      name: '@mmorpg/module-hello',
      private: true,
      type: 'module',
      mmorpg: { entry: './src/index.ts' },
    }),
  );
  await writeFile(resolve(moduleDir, 'src/index.ts'), source('hello v1'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('hot reload from disk', () => {
  it('re-imports an edited module and swaps it in without a restart', async () => {
    const sources = await discoverModules([dir]);
    const { server } = testServer(await loadEnabledModules(sources, ['hello']));
    for (const [id, s] of sources) server.moduleSources.set(id, () => s.load(true));
    await server.start();
    try {
      expect(await server.executeCommand('hello', {})).toEqual({ ok: true, output: 'hello v1' });
      await writeFile(resolve(moduleDir, 'src/index.ts'), source('hello v2'));
      expect(await server.executeCommand('reload', { module: 'hello' })).toEqual({
        ok: true,
        output: 'reloaded hello',
      });
      expect(await server.executeCommand('hello', {})).toEqual({ ok: true, output: 'hello v2' });
    } finally {
      await server.stop();
    }
  });
});
