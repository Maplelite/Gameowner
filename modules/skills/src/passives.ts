import type { ContentSnapshot, ModuleContext } from '@mmorpg/sdk';
import type { CharactersApi } from '@mmorpg/module-characters';
import { BARE_HANDS, type CombatApi } from '@mmorpg/module-combat';
import { passiveModifiers, skillDefs, type SkillDef } from './content.js';

/** The modifier source of a skill's passive: one per skill, so removing it is exact. */
export const passiveSource = (skillId: number) => `skill:${skillId}`;

/**
 * Passives that apply (design 9.1, 5.2.3; B5.4c): each learned skill's `passive.modifiers`
 * at its level, on the character through characters' modifiers under the source
 * `skill:<id>`. The owner of a source puts it back: on entering the world, after a learn,
 * an SP reset or a content change, and when the weapon changes (a weapon mastery holds only
 * with its weapon types). Modifiers go with the character's stats when it leaves the world.
 */
export class Passives {
  /** The skills whose modifiers each character in the world has now. */
  private readonly applied = new Map<number, Set<number>>();
  private cache: { snapshot: ContentSnapshot; skills: SkillDef[] } | undefined;

  constructor(private readonly ctx: ModuleContext) {}

  private characters(): CharactersApi {
    return this.ctx.modules.api<CharactersApi>('characters')!;
  }

  /** Skills with passive modifiers, read again when the content changes. */
  private skills(): SkillDef[] {
    const snapshot = this.ctx.content.snapshot();
    if (this.cache?.snapshot !== snapshot) {
      const skills = [...snapshot.all(skillDefs).values()].filter(
        (s) => s.passive.modifiers.length > 0,
      );
      this.cache = { snapshot, skills };
    }
    return this.cache.skills;
  }

  /** The weapon type a character holds: combat's, or characters' registry, or bare hands. */
  private weapon(characterId: number): string {
    const combat = this.ctx.modules.api<CombatApi>('combat')!;
    const entity = combat.entityOf(characterId);
    if (entity !== undefined) return combat.weaponOf(entity).key;
    return this.characters().equipment.weapon(characterId) ?? BARE_HANDS;
  }

  /**
   * Puts the modifiers of every skill the character holds at `levels` back, at those
   * levels, and takes away those of skills it no longer holds (or whose weapon it no longer
   * holds). Nothing while its stats are not loaded: entering the world applies them.
   */
  apply(characterId: number, levels: ReadonlyMap<number, number>): void {
    const stats = this.characters().stats;
    if (!stats.ifLoaded(characterId)) return;
    const before = this.applied.get(characterId) ?? new Set<number>();
    const now = new Set<number>();
    const weapon = this.weapon(characterId);
    for (const skill of this.skills()) {
      const level = levels.get(skill.id) ?? 0;
      const weapons = skill.casting.weapons;
      if (level <= 0 || (weapons.length > 0 && !weapons.includes(weapon))) continue;
      const source = passiveSource(skill.id);
      stats.removeBySource(characterId, source);
      for (const m of passiveModifiers(skill, level))
        stats.addModifier(characterId, { source, ...m });
      now.add(skill.id);
    }
    for (const id of before) if (!now.has(id)) stats.removeBySource(characterId, passiveSource(id));
    this.applied.set(characterId, now);
  }

  /** The character left the world: its stats (and the modifiers) went with it. */
  forget(characterId: number): void {
    this.applied.delete(characterId);
  }
}
