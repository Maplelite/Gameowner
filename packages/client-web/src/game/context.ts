import { create } from 'zustand';

/** What the context key (`interact`, E by default) would use now (B5.9h). */
export type ContextPick =
  | { kind: 'none' }
  | { kind: 'node' }
  | { kind: 'portal' }
  | { kind: 'npc'; entity: number }
  | { kind: 'event'; entity: number };

interface ContextUi {
  pick: ContextPick;
}

/**
 * The world writes the key's choice here as the player moves; the phone's round context
 * button reads it, so the button and the key never disagree.
 */
export const useContextPick = create<ContextUi>(() => ({ pick: { kind: 'none' } }));
