import type { EntityId } from '@mmorpg/sdk';
import type { Point } from './shapes.js';

/**
 * Whom an action is for (design 9.9): enemies, allies (friends and the caster), the
 * caster's party, guild or faction, neutral targets, monsters, players, the caster only, or
 * anyone.
 */
export type TargetFilter =
  | 'enemy'
  | 'ally'
  | 'self'
  | 'party'
  | 'guild'
  | 'faction'
  | 'neutral'
  | 'monster'
  | 'player'
  | 'any';

/** What an attack or a skill asks its aim for. */
export interface AimRequest {
  filter: TargetFilter;
  /** How far the action reaches from the attacker, in pixels (target sizes are added). */
  range: number;
  /** The way the action faces (radians): with nothing chosen, targets ahead come first. */
  facing?: number;
  /** Lag compensation: targets are measured where they were this long ago. */
  rewindMs?: number;
  /** A skill for friends cannot hit its caster when false (default true): see B5.5b. */
  self?: boolean;
  /**
   * Leave the aimer's side effects (an enemy picked becomes the target, a friend out of
   * reach is dropped) until `Aims.settle`: a cast that may still be refused for its cost
   * changes nothing on screen.
   */
  defer?: boolean;
}

/** The target an action goes to, and where it stands (rewound when asked). */
export interface Aim {
  entity: EntityId;
  at: Point;
}

/**
 * Why an action has nobody to go to, when its aimer requires one (targeting's
 * `requireTarget`): nobody in reach (`no_target`), or the chosen target is out of reach
 * (`too_far`). Undefined: the action may go along its facing.
 */
export type Missing = 'no_target' | 'too_far';

/** Says whether an action that found nobody must be refused (see `Aims.missing`). */
export type Absent = (attacker: EntityId, request: AimRequest) => Missing | undefined;

/** Answers where an action goes: the attacker's chosen target, or one picked for it. */
export type Settle = (attacker: EntityId) => void;

export type Aimer = (attacker: EntityId, request: AimRequest) => Aim | undefined;

/**
 * Where attacks and skills aim (design 8.3, Review D37): targeting registers here, so
 * combat and skills never depend on it. With no aimer, nothing is chosen and every attack
 * goes along the facing.
 */
export class Aims {
  private readonly aimers: { name: string; aimer: Aimer; missing?: Absent; settle?: Settle }[] = [];

  /**
   * Adds an aimer; the first registered answers. `missing` says, when the aimer found
   * nobody, whether the action must be refused. Gives the function that removes it.
   */
  register(name: string, aimer: Aimer, missing?: Absent, settle?: Settle): () => void {
    if (this.aimers.some((a) => a.name === name)) throw new Error(`${name} is already registered`);
    const entry = {
      name,
      aimer,
      ...(missing ? { missing } : {}),
      ...(settle ? { settle } : {}),
    };
    this.aimers.push(entry);
    return () => {
      const i = this.aimers.indexOf(entry);
      if (i >= 0) this.aimers.splice(i, 1);
    };
  }

  /** Whether anything aims (targeting is on). */
  get active(): boolean {
    return this.aimers.length > 0;
  }

  /**
   * Whether an action that found nobody (`resolve` gave undefined) must be refused, and
   * why. Always undefined without a requiring aimer, for monsters, and for the rest the
   * aimer does not require a target of: those go along the facing.
   */
  missing(attacker: EntityId, request: AimRequest): Missing | undefined {
    return this.aimers[0]?.missing?.(attacker, request);
  }

  /** Applies what a deferred `resolve` held back (the cast went ahead or was refused for the aim). */
  settle(attacker: EntityId): void {
    this.aimers[0]?.settle?.(attacker);
  }

  resolve(attacker: EntityId, request: AimRequest): Aim | undefined {
    return this.aimers[0]?.aimer(attacker, request);
  }
}
