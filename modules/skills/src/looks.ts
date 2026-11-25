import type { ModuleContext } from '@mmorpg/sdk';
import { skillDefs, type SkillDef } from './content.js';

/** What clients play for a skill (design 9.2, B5.9b): its animation and presentation. */
export interface SkillLook {
  skill: number;
  /** The casting animation (`casting.animation`); empty: the client's own choice. */
  animation: string;
  /** Effect sprites (keys of the client's effect art) and where they play. */
  sprites: SkillDef['presentation']['sprites'];
  /** Screen shake on a hit, in pixels. */
  screenShake: number;
  hitStopMs: number;
}

/**
 * Every skill's look in the published content, for `GET /api/skills/looks`: casts, hits
 * and projectiles name only a skill id (or none), so clients read how each one looks once
 * per content version. Skills with nothing to show are left out.
 */
export function skillLooks(ctx: ModuleContext): SkillLook[] {
  const out: SkillLook[] = [];
  for (const s of ctx.content.snapshot().all(skillDefs).values()) {
    const p = s.presentation;
    if (!s.casting.animation && p.sprites.length === 0 && p.screen_shake === 0) continue;
    out.push({
      skill: s.id,
      animation: s.casting.animation,
      sprites: p.sprites,
      screenShake: p.screen_shake,
      hitStopMs: p.hit_stop_ms,
    });
  }
  return out;
}

/** What `animationFor` needs of a weapon type (combat's weapon type content). */
export interface WeaponArt {
  key: string;
  /** The weapon's own basic-attack animation. */
  animation: string;
  /** The animations its art has; empty for all. */
  animations: readonly string[];
}

/**
 * The animation a cast plays with a weapon (B5.11): the skill's one for that weapon type,
 * else its default. When the weapon's art lacks it, the weapon's own attack animation plays
 * instead (a bow has no slash: a slash skill shows the shot), so a cast never plays idle.
 * Empty when the skill names none: the client's own choice.
 */
export function animationFor(skill: SkillDef, weapon: WeaponArt): string {
  const wanted = skill.casting.weapon_animations[weapon.key] ?? skill.casting.animation;
  if (!wanted) return '';
  if (weapon.animations.length === 0 || weapon.animations.includes(wanted)) return wanted;
  return weapon.animation || 'slash';
}
