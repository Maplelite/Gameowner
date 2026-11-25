import { useEffect, useRef, useState } from 'react';

/**
 * The map's weather (owner, 20 November: "That should have all weather stuff to add some
 * ambiance"): rain, snow, fog or falling leaves over the whole game, from the Pixel Burst weather
 * pack (assets/weather, credited there). Each sheet is one row of frames that tile seamlessly;
 * the current frame is repeated across the screen and the frames step at the pack's speed. Under
 * the HUD, and it never takes a tap.
 */

export interface WeatherData {
  kind: 'none' | 'rain' | 'snow' | 'fog' | 'leaves';
  opacity: number;
  scale: number;
}

const SHEETS: Record<
  Exclude<WeatherData['kind'], 'none'>,
  { file: string; w: number; h: number; frames: number; fps: number }
> = {
  rain: { file: 'rain_heavy.png', w: 128, h: 128, frames: 8, fps: 12 },
  snow: { file: 'snow_light.png', w: 128, h: 128, frames: 16, fps: 10 },
  fog: { file: 'fog.png', w: 256, h: 144, frames: 16, fps: 8 },
  leaves: { file: 'leaves.png', w: 128, h: 128, frames: 16, fps: 10 },
};

const NONE: WeatherData = { kind: 'none', opacity: 0, scale: 2 };
let push: ((w: { map: WeatherData; scene: WeatherData | null }) => void) | null = null;
let last: { map: WeatherData; scene: WeatherData | null } = { map: NONE, scene: null };

/** Sets the weather of the map the player is on (the world calls this on each map). */
export function setWeather(w: Partial<WeatherData> | null | undefined): void {
  // A scene's weather stays: the map can finish loading after the scene has begun.
  last = { ...last, map: { ...NONE, ...(w ?? {}) } };
  push?.(last);
}

/**
 * A scene's weather (events.screen `weather`): over the scene's cover, under its words, until
 * the scene gives back the map's own (`map`, here null).
 */
export function setSceneWeather(w: Partial<WeatherData> | null): void {
  last = { ...last, scene: w ? { ...NONE, ...w } : null };
  push?.(last);
}

export function Weather() {
  const [state, setState] = useState(last);
  const weather = state.scene ?? state.map;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    push = setState;
    return () => {
      push = null;
    };
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || weather.kind === 'none') return;
    const sheet = SHEETS[weather.kind];
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}assets/weather/${sheet.file}`;
    let frame = 0;
    let raf = 0;
    let lastStep = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - lastStep < 1000 / sheet.fps) return;
      lastStep = now;
      const ctx = c.getContext('2d');
      if (!ctx || !img.complete || img.naturalWidth === 0) return;
      const width = c.clientWidth;
      const height = c.clientHeight;
      if (c.width !== width || c.height !== height) {
        c.width = width;
        c.height = height;
      }
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, width, height);
      const tw = sheet.w * weather.scale;
      const th = sheet.h * weather.scale;
      for (let y = 0; y < height; y += th)
        for (let x = 0; x < width; x += tw)
          ctx.drawImage(img, frame * sheet.w, 0, sheet.w, sheet.h, x, y, tw, th);
      frame = (frame + 1) % sheet.frames;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [weather.kind, weather.scale]);
  if (weather.kind === 'none') return null;
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      data-weather={weather.kind}
      style={{
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        opacity: weather.opacity,
        pointerEvents: 'none',
        // The map's: over the game, under the HUD. A scene's: over its cover (3), under its words.
        zIndex: state.scene ? 5 : 1,
      }}
    />
  );
}
