import { z } from 'zod';

/**
 * Module layers (design 2.9.2). A module may depend on its own layer or lower ones.
 * Layer 0 is the core kernel, which is not a module.
 */
export const LAYERS = ['foundation', 'gameplay', 'social', 'meta'] as const;
export type Layer = (typeof LAYERS)[number];

export function layerRank(layer: Layer): number {
  return LAYERS.indexOf(layer) + 1;
}

export const MODULE_ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/**
 * Ids no module may take: the kernel's own settings and secrets are stored as `core`, and
 * the settings screen shows them as `server` (B4.2c).
 */
export const RESERVED_MODULE_IDS: readonly string[] = ['core', 'server'];

const semverRange = z.string().min(1);

export const moduleManifestSchema = z
  .object({
    id: z.string().regex(MODULE_ID_PATTERN, 'module ids are lowercase kebab-case'),
    version: z.string().regex(/^\d+\.\d+\.\d+(-[\w.]+)?$/, 'version must be semver'),
    layer: z.enum(LAYERS),
    /** Semver range of the SDK this module was built against. */
    sdk: semverRange.default('^0.1.0'),
    requires: z.record(z.string(), semverRange).prefault({}),
    optional: z.record(z.string(), semverRange).prefault({}),
    /** Data needs one writer across processes once channels exist (design 2.26.1). */
    sharedState: z.boolean().default(false),
    /** Hot reload falls back to a full server restart for this module (design 2.26.5). */
    requiresRestart: z.boolean().default(false),
    /**
     * Version of the runtime state handed from serialize to restore. When it changes
     * between reloads, restore is skipped and state is rebuilt from persistence.
     */
    stateVersion: z.number().int().nonnegative().default(0),
    /** Tables this module owns. Every name must start with the module id prefix. */
    tables: z.array(z.string()).default([]),
    /**
     * The module edits all configuration through `ctx.config`: every module's settings, the
     * server's config and the secrets (the editor's settings screen, B4.2c), and moves the
     * whole game between servers through `ctx.transfer` (B4.8b). Meta layer only; for every
     * other module each call of `ctx.config` and `ctx.transfer` is refused.
     */
    configAdmin: z.boolean().default(false),
  })
  .superRefine((m, ctx) => {
    if (RESERVED_MODULE_IDS.includes(m.id)) {
      ctx.addIssue({ code: 'custom', message: `${m.id} is the kernel's own id` });
    }
    if (m.configAdmin && m.layer !== 'meta') {
      ctx.addIssue({ code: 'custom', message: 'only a meta-layer module can be configAdmin' });
    }
    for (const dep of [...Object.keys(m.requires), ...Object.keys(m.optional)]) {
      if (dep === m.id) ctx.addIssue({ code: 'custom', message: `${m.id} depends on itself` });
    }
    for (const dep of Object.keys(m.requires)) {
      if (dep in m.optional) {
        ctx.addIssue({ code: 'custom', message: `${dep} is both required and optional` });
      }
    }
    for (const table of m.tables) {
      if (!isOwnTableName(m.id, table)) {
        ctx.addIssue({
          code: 'custom',
          message: `table ${table} must be ${m.id.replace(/-/g, '_')} or start with ${tablePrefix(m.id)} or character_`,
        });
      }
    }
  });

export type ModuleManifestInput = z.input<typeof moduleManifestSchema>;
export type ModuleManifest = z.output<typeof moduleManifestSchema>;

/** Table prefix for a module: the id with dashes turned into underscores. */
export function tablePrefix(moduleId: string): string {
  return `${moduleId.replace(/-/g, '_')}_`;
}

/**
 * Per-character tables use the shared character_ prefix whatever module owns them
 * (inventory owns character_storage, skills owns character_skill_points, design 5.2).
 * Ownership is still exclusive: the module lint rejects two owners for one table.
 */
export function isOwnTableName(moduleId: string, table: string): boolean {
  // The module id itself is also allowed: characters owns the table named characters (5.2.1).
  return (
    table === moduleId.replace(/-/g, '_') ||
    table.startsWith(tablePrefix(moduleId)) ||
    table.startsWith('character_')
  );
}
