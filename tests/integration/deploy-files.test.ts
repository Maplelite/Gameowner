import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFromEnv } from '@mmorpg/core';
import { readDockerfile, ROOT } from '../support/image.js';

/**
 * The deploy files agree with each other and with the server (B9.0b): Railway starts what
 * the image starts, checks /healthz, and nothing secret is in the image or the repository.
 */

const recipe = readDockerfile();
const railway = JSON.parse(readFileSync(resolve(ROOT, 'railway.json'), 'utf8')) as {
  build: { builder: string; dockerfilePath: string };
  deploy: Record<string, unknown>;
};
const ignored = readFileSync(resolve(ROOT, '.dockerignore'), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'));

describe('the deploy files (B9.0b)', () => {
  it('start a live server behind one proxy that seeds a new database and serves both apps', () => {
    expect(recipe.env).toEqual({
      NODE_ENV: 'production',
      SERVER_ROLE: 'live',
      TRUST_PROXY: '1',
      SEED_EMPTY: '1',
      // The new database's game is the opening (G1); the demo world stays off.
      GAME_WORLD: 'opening',
      DEMO_WORLD: '0',
      SECOND_PASSWORD: 'optional',
      CLIENT_DIR: 'packages/client-web/dist',
      EDITOR_DIR: 'packages/editor/dist',
    });
    // The image's environment with Railway's three variables is a valid server config.
    const config = configFromEnv({
      ...recipe.env,
      DATABASE_URL: 'postgres://u:p@db.internal:5432/railway',
      SECRETS_KEY: Buffer.alloc(32, 7).toString('base64'),
      PORT: '8080',
    });
    expect(config).toMatchObject({
      serverRole: 'live',
      trustProxy: 1,
      seedEmpty: true,
      host: '0.0.0.0',
      port: 8080,
    });
  });

  it('build both web apps, and Railway runs the image as it is', () => {
    expect(recipe.builds.join(' && ')).toBe(
      'pnpm --filter @mmorpg/client-web build && pnpm --filter @mmorpg/editor build',
    );
    expect(railway.build).toEqual({ builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' });
    expect(railway.deploy.startCommand).toBe(recipe.command.join(' '));
    expect(railway.deploy).toMatchObject({
      healthcheckPath: '/healthz',
      // One world per server: players on two copies would not see each other.
      numReplicas: 1,
      restartPolicyType: 'ON_FAILURE',
    });
    // Long enough for a first start (migrations, seed and publish), and for a stop to save.
    expect(railway.deploy.healthcheckTimeout).toBeGreaterThanOrEqual(120);
    expect(railway.deploy.drainingSeconds).toBeGreaterThanOrEqual(10);
  });

  it('keep secrets, local settings and art sources out of the image', () => {
    for (const entry of [
      '**/node_modules',
      '**/dist',
      '.git',
      'assets',
      'tests',
      '.env',
      '.test-database-url',
      'backups',
    ]) {
      expect(ignored, entry).toContain(entry);
    }
    const dockerfile = readFileSync(resolve(ROOT, 'Dockerfile'), 'utf8');
    // They come from the host's variables only (Railway sets PORT and DATABASE_URL).
    expect(dockerfile).not.toMatch(/^(ENV|ARG) (DATABASE_URL|SECRETS_KEY|PORT)\b/m);
    expect(JSON.stringify(railway)).not.toMatch(/DATABASE_URL|SECRETS_KEY/);
  });
});
