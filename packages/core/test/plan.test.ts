import { describe, expect, it } from 'vitest';
import { defineModule, type ModuleManifestInput } from '@mmorpg/sdk';
import { ModuleLoadError, planModules } from '../src/modules/plan.js';

const mod = (m: Partial<ModuleManifestInput> & { id: string }) =>
  defineModule({ manifest: { version: '1.0.0', layer: 'gameplay', ...m } });

function failure(fn: () => unknown): ModuleLoadError {
  try {
    fn();
  } catch (err) {
    if (err instanceof ModuleLoadError) return err;
    throw err;
  }
  throw new Error('expected a ModuleLoadError');
}

describe('module planning', () => {
  it('orders modules by dependency, optional ones included', () => {
    const order = planModules([
      mod({ id: 'skills', requires: { combat: '^1.0.0' }, optional: { classes: '^1.0.0' } }),
      mod({ id: 'combat', requires: { characters: '^1.0.0' } }),
      mod({ id: 'characters', layer: 'foundation' }),
      mod({ id: 'classes', layer: 'foundation', requires: { characters: '^1.0.0' } }),
    ]).map((p) => p.manifest.id);
    expect(order.indexOf('characters')).toBeLessThan(order.indexOf('combat'));
    expect(order.indexOf('classes')).toBeLessThan(order.indexOf('skills'));
    expect(order.indexOf('combat')).toBeLessThan(order.indexOf('skills'));
  });

  it('fails fast naming a missing required dependency', () => {
    const err = failure(() =>
      planModules([mod({ id: 'combat', requires: { characters: '^1.0.0' } })]),
    );
    expect(err.message).toBe('combat requires module characters, which is not enabled');
    expect(err.moduleId).toBe('combat');
    expect(err.missing).toBe('characters');
  });

  it('degrades when an optional dependency is missing', () => {
    expect(planModules([mod({ id: 'mobs', optional: { skills: '^1.0.0' } })])).toHaveLength(1);
  });

  it('rejects upward layer dependencies', () => {
    const err = failure(() =>
      planModules([
        mod({ id: 'paperdoll', layer: 'foundation', optional: { items: '^1.0.0' } }),
        mod({ id: 'items' }),
      ]),
    );
    expect(err.message).toMatch(/upward layer dependency/);
  });

  it('requires meta modules to keep every dependency optional', () => {
    const err = failure(() =>
      planModules([
        mod({ id: 'admin', layer: 'meta', requires: { chat: '^1.0.0' } }),
        mod({ id: 'chat', layer: 'social' }),
      ]),
    );
    expect(err.message).toMatch(/meta module/);
  });

  it('rejects cycles, optional edges included', () => {
    const err = failure(() =>
      planModules([
        mod({ id: 'quests', optional: { npcs: '^1.0.0' } }),
        mod({ id: 'npcs', optional: { quests: '^1.0.0' } }),
      ]),
    );
    expect(err.message).toMatch(
      /dependency cycle: (npcs -> quests -> npcs|quests -> npcs -> quests)/,
    );
  });

  it('checks semver ranges and the SDK version', () => {
    expect(
      failure(() =>
        planModules([
          mod({ id: 'combat', requires: { characters: '^2.0.0' } }),
          mod({ id: 'characters', layer: 'foundation' }),
        ]),
      ).message,
    ).toBe('combat needs characters ^2.0.0, but characters 1.0.0 is enabled');
    expect(failure(() => planModules([mod({ id: 'x', sdk: '^9.0.0' })])).message).toMatch(
      /needs SDK/,
    );
  });

  it('validates manifests', () => {
    expect(failure(() => planModules([mod({ id: 'Bad_Id' })])).message).toMatch(/kebab-case/);
    expect(
      failure(() => planModules([mod({ id: 'inventory', tables: ['items_defs'] })])).message,
    ).toMatch(/must be inventory or start with inventory_ or character_/);
    expect(failure(() => planModules([mod({ id: 'a' }), mod({ id: 'a' })])).message).toMatch(
      /listed twice/,
    );
  });
});
