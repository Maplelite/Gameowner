import { useEffect, useMemo, useRef, useState } from 'react';
import { resolverOf, useSavedLooks } from '../looks/saved-looks.js';
import {
  composeFrame,
  createLpcLibrary,
  presetFromData,
  type Look,
  type PaperdollCatalog,
  type PaperdollLibrary,
} from '@mmorpg/render-core';
import { DEFAULT_SPRITE_DEF, parseMobLook, type LpcManifest } from '@mmorpg/shared';
import { loadManifest } from '../sprites/lpc-art.js';

const SCALE = 2;
const preset = presetFromData(DEFAULT_SPRITE_DEF);

/**
 * A small preview of the idle animation an NPC plays, for a paper-doll look (the LPC art the
 * previewer draws). A look drawn from a whole monster sheet has no preview here.
 */
export function IdlePreview({ sprite, animation }: { sprite: string; animation: string }) {
  const saved = useSavedLooks();
  const [lpc, setLpc] = useState<LpcManifest | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const [, setLoaded] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    void loadManifest().then(setLpc);
  }, []);
  const library = useMemo<(PaperdollLibrary & PaperdollCatalog) | null>(
    () => (lpc ? createLpcLibrary(lpc, preset, { baseUrl: '/assets/lpc/' }) : null),
    [lpc],
  );
  const look = useMemo<Look | null>(() => {
    const parsed = parseMobLook(sprite, resolverOf(saved));
    return 'look' in parsed && parsed.look.kind === 'paperdoll' ? parsed.look.layers : null;
  }, [sprite, saved]);
  const def = preset.animations[animation] ?? preset.animations['stand']!;
  const frames = def.cycle?.length ?? def.frames;

  useEffect(() => {
    setTick(0);
    if (frames < 2) return;
    const timer = setInterval(() => setTick((t) => t + 1), def.frameMs);
    return () => clearInterval(timer);
  }, [animation, frames, def.frameMs]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !library || !look) return;
    if (library.ready && !library.ready(look)) {
      el.dataset.drawn = '';
      void library.prepare?.(look).then(() => setLoaded((n) => n + 1));
      return;
    }
    const raster = composeFrame(look, library, preset, animation, 'down', tick % frames);
    const off = document.createElement('canvas');
    off.width = raster.width;
    off.height = raster.height;
    const image = off.getContext('2d')!.createImageData(raster.width, raster.height);
    image.data.set(raster.pixels);
    off.getContext('2d')!.putImageData(image, 0, 0);
    el.width = raster.width * SCALE;
    el.height = raster.height * SCALE;
    const ctx = el.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.drawImage(off, 0, 0, el.width, el.height);
    el.dataset.drawn = `${animation}:${tick % frames}`;
  });

  if (!look) {
    return <p className="muted">No preview: this look is not a paper doll.</p>;
  }
  if (lpc === null) return <p className="muted">No preview: the LPC sprites are missing.</p>;
  return (
    <canvas
      ref={canvas}
      className="idle-preview"
      aria-label="Animation preview"
      style={{ imageRendering: 'pixelated' }}
    />
  );
}
