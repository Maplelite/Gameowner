import { c, defineMessage } from '@mmorpg/sdk';

/**
 * Casts a learned skill (design 9.3) facing a direction (0 up, 1 left, 2 down, 3 right).
 * `tick` is the snapshot tick the client was showing, for lag compensation.
 */
export const castSkill = defineMessage(
  'skills.cast',
  c.object({ skill: c.u32, tick: c.u32, facing: c.u8 }),
  { direction: 'client', rateLimit: { perSecond: 10, burst: 20 } },
);

/**
 * Casts a learned skill at a ground spot the player picked (design 9.3 step 1, B5.5): a
 * teleport goes there and a ground zone is placed there, each at most its own reach from
 * where the caster stands when it lands; every skill faces it, and no target is aimed at.
 * `tick` is for lag compensation, as in `skills.cast`.
 */
export const castAt = defineMessage(
  'skills.cast-at',
  c.object({ skill: c.u32, tick: c.u32, x: c.position, y: c.position }),
  { direction: 'client', rateLimit: { perSecond: 10, burst: 20 } },
);

/**
 * Casts a revive at a fallen ally the player named (B5.13): `target` is the entity of the
 * dead player. Other skills ignore it. Without it (`skills.cast`) a revive goes to the nearest
 * fallen friend in range.
 */
export const castOn = defineMessage(
  'skills.cast-on',
  c.object({ skill: c.u32, tick: c.u32, facing: c.u8, target: c.u32 }),
  { direction: 'client', rateLimit: { perSecond: 10, burst: 20 } },
);

/**
 * A revive worked (B5.13), to both players: `role` 0 to the one who cast it ('You woke
 * {name}.'), 1 to the one woken ('{name} woke you with {skill}.'); `name` is the other
 * player's name, `skill` the skill's name (a string key).
 */
export const revivedNotice = defineMessage(
  'skills.revived',
  c.object({ skill: c.u32, skillName: c.string, role: c.u8, name: c.string }),
  { direction: 'server' },
);

/**
 * The player lets go of a charged or channelled skill (B5.4c): a charge fires, a channel
 * stops. The server times the hold on its own clock; `tick` is for lag compensation of the
 * charge's hit and `facing` aims it (0 up, 1 left, 2 down, 3 right).
 */
export const releaseCast = defineMessage(
  'skills.release',
  c.object({ skill: c.u32, tick: c.u32, facing: c.u8 }),
  { direction: 'client', rateLimit: { perSecond: 10, burst: 20 } },
);

/** A charged skill let go, to players near the caster, with how long it was held (B5.4c). */
export const castReleased = defineMessage(
  'skills.cast-release',
  c.object({
    caster: c.u32,
    skill: c.u32,
    heldMs: c.u32,
    /** The charge stage reached (B5.11; 0 for none) and the animation to play. */
    stage: c.u8,
    animation: c.string,
  }),
  { direction: 'server' },
);

/**
 * A held charge reached its next stage (B5.11), to the caster: the skill and the stage
 * (1 for the first) out of `stages`, so the HUD can show it filling.
 */
export const chargeStageMessage = defineMessage(
  'skills.charge-stage',
  c.object({ skill: c.u32, stage: c.u8, stages: c.u8 }),
  { direction: 'server' },
);

/**
 * A trigger fired (a proc or a counter, B5.4c), to players near its holder, for its look:
 * the skill and the other side (0 for none).
 */
export const triggeredMessage = defineMessage(
  'skills.triggered',
  c.object({ caster: c.u32, skill: c.u32, target: c.u32 }),
  { direction: 'server' },
);

/** The player cancels their own cast; costs come back only before the release. */
export const cancelCast = defineMessage('skills.cancel', c.empty, {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 10 },
});

/**
 * A cast the server refused: a string key (`skills.error.*`) with the parameters its text
 * fills in (`resource` for 'Not enough {resource}.'), and the wait for a cooldown.
 */
export const castRefused = defineMessage(
  'skills.refused',
  c.object({
    skill: c.u32,
    messageKey: c.string,
    params: c.array(c.object({ key: c.string, value: c.string })),
    ms: c.u32,
  }),
  { direction: 'server' },
);

/**
 * A cast started, to players near the caster: they play its animation and telegraph.
 * `facing` is radians when `aimed`; otherwise the caster casts the way it faces.
 * `durationMs` runs to the last active frame.
 */
export const castStarted = defineMessage(
  'skills.cast-start',
  c.object({
    caster: c.u32,
    skill: c.u32,
    level: c.u8,
    aimed: c.bool,
    facing: c.f32,
    windupMs: c.u32,
    durationMs: c.u32,
    /**
     * The animation to play for the caster's weapon (B5.11): the skill's own, its
     * weapon-specific one, or the weapon's attack animation when its art lacks that one.
     * Empty: the client's own choice.
     */
    animation: c.string,
  }),
  { direction: 'server' },
);

/** A cast ended, to players near the caster; `cancelled` when it ended before its last active frame. */
export const castEnded = defineMessage(
  'skills.cast-end',
  c.object({ caster: c.u32, skill: c.u32, cancelled: c.bool }),
  { direction: 'server' },
);

/**
 * A skill's cooldown, to the caster after each cast: milliseconds until it can be cast
 * again, charges left and the time to the next one, and its shared group's cooldown.
 */
export const cooldownMessage = defineMessage(
  'skills.cooldown',
  c.object({
    skill: c.u32,
    readyMs: c.u32,
    charges: c.u8,
    rechargeMs: c.u32,
    group: c.string,
    groupMs: c.u32,
  }),
  { direction: 'server' },
);

/** A toggle went on or off, to its caster. */
export const toggleMessage = defineMessage(
  'skills.toggle',
  c.object({ skill: c.u32, on: c.bool }),
  {
    direction: 'server',
  },
);

/** Hotbar slot kinds on the wire. */
export const HOTBAR_KINDS = ['empty', 'skill', 'item'] as const;

/** Puts a skill or an item in a hotbar slot, or empties it (kind 0 empty, 1 skill, 2 item). */
export const setHotbarSlot = defineMessage(
  'skills.hotbar-set',
  c.object({ slot: c.u8, kind: c.u8, ref: c.u32 }),
  { direction: 'client', rateLimit: { perSecond: 5, burst: 20 } },
);

/**
 * Two hotbar slots change places (the skill bar's drag, B5.9): what is stored in them moves
 * in one step, never what a form shows there.
 */
export const swapHotbarSlots = defineMessage('skills.hotbar-swap', c.object({ a: c.u8, b: c.u8 }), {
  direction: 'client',
  rateLimit: { perSecond: 5, burst: 20 },
});

/** The player's hotbar: on entering the world and after each change. */
export const hotbarMessage = defineMessage(
  'skills.hotbar',
  c.object({
    slots: c.array(c.object({ slot: c.u8, kind: c.u8, ref: c.u32 })),
    /** How many slots the hotbar has (`hotbarSlots`): the phone's skill pages (B5.9d). */
    size: c.u8,
  }),
  { direction: 'server' },
);

/**
 * What the skill bar shows of each skill on the player's hotbar (B5.9), sent with every
 * `skills.hotbar`: its name (a string key) and icon (an art key, empty for none), the
 * learned level, what a cast costs at that level (`cost` of `resource`, plus `costPercent`
 * of its maximum, and `hpCost`), its cooldown, charges (with the time each takes to come
 * back) and shared group, and how its key
 * works (`hold`: 0 a press casts, 1 hold to charge and let go, 2 hold to channel), and
 * its `category` (`active`, `passive`, `buff`, `toggle`): a passive does nothing on a key,
 * and only an active skill's cast repeats while its key is held.
 */
export const barMessage = defineMessage(
  'skills.bar',
  c.object({
    skills: c.array(
      c.object({
        skill: c.u32,
        level: c.u16,
        name: c.string,
        icon: c.string,
        resource: c.string,
        cost: c.u32,
        costPercent: c.f32,
        hpCost: c.u32,
        cooldownMs: c.u32,
        charges: c.u8,
        rechargeMs: c.u32,
        group: c.string,
        hold: c.u8,
        category: c.string,
      }),
    ),
  }),
  { direction: 'server' },
);

/**
 * A mastery book's roll (B5.4d, B6.3), to its reader: the skill and its name (a string
 * key), whether the master level rose, and the master level now. The skills' strings
 * `skills.master.raised` and `skills.master.failed` say it.
 */
export const masterRolledMessage = defineMessage(
  'skills.master-rolled',
  c.object({ skill: c.u32, name: c.string, raised: c.bool, master: c.u16 }),
  { direction: 'server' },
);
