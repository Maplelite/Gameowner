import type { ComponentType } from 'react';
import { create } from 'zustand';

/**
 * A round button a module puts on the phone's HUD in a spot the layout reserves (B5.9d):
 * the Shop spot, under the Menu button. The cash shop (B7.11) registers `shop`; with
 * nothing registered the spot stays empty and draws nothing.
 */
export interface HudButton {
  /** A lucide-react icon (or any component that takes a size). */
  icon: ComponentType<{ size?: number }>;
  label: string;
  open(): void;
}

/** The spots modules may fill. */
export type HudSpot = 'shop';

export const useHudButtons = create<{ spots: Partial<Record<HudSpot, HudButton>> }>(() => ({
  spots: {},
}));

/** Puts a button in a spot; gives the function that takes it out again. */
export function registerHudButton(spot: HudSpot, button: HudButton): () => void {
  useHudButtons.setState((s) => ({ spots: { ...s.spots, [spot]: button } }));
  return () => {
    if (useHudButtons.getState().spots[spot] !== button) return;
    useHudButtons.setState((s) => {
      const { [spot]: _, ...rest } = s.spots;
      return { spots: rest };
    });
  };
}
