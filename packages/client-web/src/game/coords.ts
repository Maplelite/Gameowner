import { create } from 'zustand';

/** Where the player stands, in whole tiles (TWOM shows it at the top of a phone's screen). */
export const useCoords = create<{ at: { x: number; y: number } | null }>(() => ({ at: null }));

/** Tells the HUD where the player is (only a change of tile touches it). */
export function setCoords(x: number, y: number, tile: number): void {
  const cx = Math.floor(x / tile);
  const cy = Math.floor(y / tile);
  const was = useCoords.getState().at;
  if (was?.x !== cx || was?.y !== cy) useCoords.setState({ at: { x: cx, y: cy } });
}

/** Forgets it (the player left the map). */
export function clearCoords(): void {
  if (useCoords.getState().at) useCoords.setState({ at: null });
}
