import { useEffect, useState } from 'react';
import { SCREEN_EFFECTS, type ScreenMessage } from '@mmorpg/module-events/client';
import { setSceneWeather, type WeatherData } from './Weather.js';

/**
 * An event's screen effect (`events.screen`, owner, 19 November: the opening scene fades to
 * white): a full-screen colour over the game and the HUD, under the dialogue box, so the text
 * still reads; or the game shaking. It never takes a tap.
 */

interface Cover {
  color: string;
  opacity: number;
  ms: number;
}

let push: ((m: ScreenMessage) => void) | null = null;
/**
 * Effects that came before the screen was up (a new player's waking scene starts while the
 * map is still loading): shown, in order, as soon as it is.
 */
const waiting: ScreenMessage[] = [];

/** Shows an effect the server sent (the game calls this for each `events.screen`). */
export function showScreenEffect(m: ScreenMessage): void {
  if (push) push(m);
  else waiting.push(m);
}

/** A scene ended: its cover fades away and its weather gives way to the map's. */
export function endScene(): void {
  setSceneWeather(null);
  const clear = SCREEN_EFFECTS.indexOf('fade-in');
  showScreenEffect({ effect: clear, color: '#000000', ms: 400, strength: 0 });
}

/** Shakes the game's canvas for `ms`, `strength` 0 to 100 (up to 12 pixels). */
function shake(ms: number, strength: number): void {
  const canvas = document.querySelector('canvas');
  if (!canvas) return;
  const size = (strength / 100) * 12;
  const start = performance.now();
  const step = (now: number) => {
    const t = now - start;
    if (t >= ms) {
      canvas.style.transform = '';
      return;
    }
    const fade = 1 - t / ms;
    const x = (Math.random() * 2 - 1) * size * fade;
    const y = (Math.random() * 2 - 1) * size * fade;
    canvas.style.transform = `translate(${x}px, ${y}px)`;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function ScreenEffect() {
  const [cover, setCover] = useState<Cover>({ color: '#ffffff', opacity: 0, ms: 0 });
  useEffect(() => {
    push = (m) => {
      const effect = SCREEN_EFFECTS[m.effect] ?? 'clear';
      if (effect === 'weather') {
        const kind = m.color as WeatherData['kind'] | 'map';
        return setSceneWeather(kind === 'map' ? null : { kind, opacity: m.strength / 100 });
      }
      if (effect === 'shake') return shake(m.ms, m.strength);
      if (effect === 'fade-out') return setCover({ color: m.color, opacity: 1, ms: m.ms });
      if (effect === 'fade-in') return setCover((c) => ({ ...c, opacity: 0, ms: m.ms }));
      if (effect === 'tint')
        return setCover({ color: m.color, opacity: m.strength / 100, ms: m.ms });
      if (effect === 'clear') return setCover((c) => ({ ...c, opacity: 0, ms: 0 }));
      // A flash: the colour at once, then back over the time.
      setCover({ color: m.color, opacity: 1, ms: 0 });
      requestAnimationFrame(() =>
        requestAnimationFrame(() => setCover({ color: m.color, opacity: 0, ms: m.ms })),
      );
    };
    for (const m of waiting.splice(0)) push(m);
    return () => {
      push = null;
    };
  }, []);
  return (
    <div
      aria-hidden="true"
      data-screen-effect=""
      style={{
        position: 'absolute',
        inset: 0,
        background: cover.color,
        opacity: cover.opacity,
        transition: `opacity ${cover.ms}ms linear`,
        pointerEvents: 'none',
        // Over the HUD (under 4: the dialogue box, so the scene's words read over it).
        zIndex: 3,
      }}
    />
  );
}
