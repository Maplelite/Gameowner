/**
 * The demo world's English text (B9.0): the names its content uses as string keys, and the
 * first-time hints. Plain short English (owner); a game translates them in the editor.
 */
export const DEMO_STRINGS: Record<string, string> = {
  'demo-world.map.town': 'Brightwater',
  'demo-world.map.meadow': 'Green Meadow',
  'demo-world.map.ruins': 'Old Ruins',
  'demo-world.portal.to_meadow': 'To Green Meadow',
  'demo-world.portal.to_town': 'To Brightwater',
  'demo-world.portal.to_ruins': 'Into the Old Ruins',

  'demo-world.stat.str': 'STR',
  'demo-world.stat.dex': 'DEX',
  'demo-world.stat.attack': 'Attack',
  'demo-world.stat.defense': 'Defense',
  'demo-world.stat.knockback_resist': 'Knockback resistance',
  'demo-world.stat.max_hp': 'Max HP',
  'demo-world.stat.max_mp': 'Max MP',
  'demo-world.stat.hp_regen': 'HP recovery',
  'demo-world.stat.mp_regen': 'MP recovery',
  'demo-world.stat.hp': 'HP',
  'demo-world.stat.mp': 'MP',

  'demo-world.job.warrior': 'Warrior',
  'demo-world.job.warrior.about': 'A fighter with a sword or an axe who hits hard up close.',
  'demo-world.job.monsters': 'Monster skills',
  'demo-world.weapon.sword': 'Sword',
  'demo-world.weapon.axe': 'Axe',

  'demo-world.skill.power_strike': 'Power Strike',
  'demo-world.skill.power_strike.about': 'A heavy blow to one enemy. Costs a little MP.',
  'demo-world.skill.slash_blast': 'Slash Blast',
  'demo-world.skill.slash_blast.about': 'A sweeping cut that hits every enemy around you.',
  'demo-world.skill.war_cry': 'War Cry',
  'demo-world.skill.war_cry.about': 'Hit 30% harder and take less damage for 30 seconds.',
  'demo-world.skill.charge': 'Charge',
  'demo-world.skill.charge.about': 'Dash forward and strike everything in your way.',
  'demo-world.skill.bone_slam': 'Bone Slam',
  'demo-world.skill.bone_toss': 'Bone Toss',
  'demo-world.status.war_cry': 'War Cry',

  'demo-world.item.short_sword': 'Short Sword',
  'demo-world.item.longsword': 'Longsword',
  'demo-world.item.war_axe': 'War Axe',
  'demo-world.item.hood': "Traveler's Hood",
  'demo-world.item.leather_armor': 'Leather Armor',
  'demo-world.item.chainmail': 'Chainmail',
  'demo-world.item.red_potion': 'Red Potion',
  'demo-world.item.red_potion.about': 'Heals 50 HP.',
  'demo-world.item.blue_potion': 'Blue Potion',
  'demo-world.item.blue_potion.about': 'Restores MP.',

  'demo-world.mob.slime': 'Slime',
  'demo-world.mob.watcher': 'Watcher',
  'demo-world.mob.bat': 'Cave Bat',
  'demo-world.mob.bone_king': 'Bone King',

  'demo-world.tip.town': 'Brightwater is safe. Rest here, then take the portal south.',
  'demo-world.tip.meadow': 'Slimes are slow and weak. Watchers shoot from afar: get close.',
  'demo-world.tip.ruins': 'Bats attack on sight. The Bone King waits in the far hall.',

  'demo-world.hint.move': 'Welcome to Brightwater! Walk with WASD or the arrow keys.',
  'demo-world.hint.portal':
    'Follow the street south to the portal. Stand on it and press E to go through.',
  'demo-world.hint.attack': 'Press J to attack the nearest monster.',
  'demo-world.hint.skills':
    'Keys 1 to 4 are your skills: Power Strike, Slash Blast, War Cry and Charge. Skills cost MP. Key 6 drinks a Red Potion (HP), key 7 a Blue Potion (MP).',
  'demo-world.hint.pickup':
    'Monsters drop items and gold. Stand by them and press Z to pick them up.',
  'demo-world.hint.bag':
    'Press I to open your bag. Double-click gear to wear it. Press U to see what you wear.',
  'demo-world.hint.equipped': 'You put it on! Better gear drops from stronger monsters.',
  'demo-world.hint.level': 'Level up! Your HP and MP are full again, and you got stronger.',
  'demo-world.hint.ruins':
    'The Bone King waits in the far hall. When the ground glows under you, step away.',
};
