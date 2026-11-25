import effects from '../../../client-web/public/assets/lpc-effects/effects.json' with { type: 'json' };

/**
 * The game client's effect art (B5.9b; `client-web/public/assets/lpc-effects/effects.json`):
 * each effect's name, and whether it loops (a status on its holder, a projectile in flight)
 * or plays once (a hit, an explosion). Skills' `presentation.sprites` and a status's
 * `look.effect` name these; publish warns about other names. The list is read from that file
 * (E15), so a new entry there is a new effect everywhere, with no change to the code.
 */
export const EFFECT_ART: Readonly<Record<string, { loop: boolean }>> = Object.freeze(
  Object.fromEntries(Object.entries(effects.effects).map(([name, e]) => [name, { loop: e.loop }])),
);

/** The name of an effect the client has art for. */
export type EffectName = string;

/** Whether the client has effect art by this name, and whether it loops. */
export function effectArt(name: string): { loop: boolean } | undefined {
  return Object.hasOwn(EFFECT_ART, name) ? EFFECT_ART[name] : undefined;
}
