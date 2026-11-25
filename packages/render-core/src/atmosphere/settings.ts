/**
 * A map's atmosphere as core-world stores it (`core-world.map` field `atmosphere`, B2.17).
 * Every effect has an off value, and the defaults are all off: a map without settings
 * looks as it always did. The defaults here match the content schema's.
 */
export interface AtmosphereSettings {
  sun: {
    /** Compass direction the light comes from, in degrees: 180 is from the south. */
    azimuth: number;
    /** Height of the sun in degrees. */
    elevation: number;
    /** Cast shadow darkness, 0 (off) to 1. */
    shadows: number;
    /** Shadow edges, 0 (crisp) to 1 (very soft). */
    softness: number;
    /** The colour shadows darken toward, #rrggbb. */
    shadow_color: string;
    /** How much darker wall faces turned away from the sun are, 0 (off) to 1. */
    shading: number;
  };
  fog: {
    color: string;
    /** Distance fog per tile beyond `start`; 0 is off. */
    density: number;
    /** Tiles behind the player where the distance fog begins. */
    start: number;
    /** Mist near the ground everywhere, 0 (off) to 1. */
    ground: number;
    /** Tiles over which the fog thins with height; 0 keeps it even. */
    height: number;
    /** The most fog anything gets. */
    max: number;
    /** Drifting wisps, 0 (even) to 1. */
    wisps: number;
  };
  depth_of_field: {
    /**
     * Blur in pixels on a 1920 x 1080 screen at the default zoom; 0 is off. It scales with
     * the scene, so a phone's smaller tiles get a smaller blur and look the same.
     */
    blur: number;
    /** Tiles in front of and behind the player that stay sharp. */
    near: number;
    far: number;
    /** Tiles over which the blur grows to full. */
    range: number;
  };
  shafts: {
    /** 0 is off. */
    intensity: number;
    color: string;
    /** Beams across the view. */
    beams: number;
    /** How much they brighten and dim, 0 to 1. */
    breathing: number;
  };
  glow: {
    /** Bloom around emissive tiles and objects, 0 (off) to 2. */
    bloom: number;
    /** Halo size in tiles. */
    radius: number;
    /** How bright object lights shine on the ground, 0 (off) to 2. */
    lights: number;
  };
  particles: ParticleSettings[];
  /** Weather over the whole screen; the client draws it (Weather.tsx), not the renderer. */
  weather: { kind: 'none' | 'rain' | 'snow' | 'fog' | 'leaves'; opacity: number; scale: number };
}

export type ParticleKind = 'motes' | 'fireflies' | 'leaves' | 'petals';

export interface ParticleSettings {
  kind: ParticleKind;
  /** How many are in view at once. */
  count: number;
  /** Tint for motes and fireflies, #rrggbb; empty for the kind's own. */
  color: string;
  size: number;
  speed: number;
  /** The map region (its id in the region layer) they drift in; 0 for the whole map. */
  region: number;
}

export const DEFAULT_ATMOSPHERE: AtmosphereSettings = {
  sun: {
    azimuth: 215,
    elevation: 45,
    shadows: 0,
    softness: 0.4,
    shadow_color: '#221c16',
    shading: 0,
  },
  fog: { color: '#d4d6ce', density: 0, start: 4, ground: 0, height: 2, max: 0.9, wisps: 0 },
  depth_of_field: { blur: 0, near: 3, far: 6, range: 10 },
  shafts: { intensity: 0, color: '#eef2ff', beams: 4, breathing: 0.15 },
  glow: { bloom: 0, radius: 0.3, lights: 0 },
  particles: [],
  weather: { kind: 'none', opacity: 0.7, scale: 2 },
};

export const DEFAULT_PARTICLE: Omit<ParticleSettings, 'kind'> = {
  count: 40,
  color: '',
  size: 1,
  speed: 1,
  region: 0,
};

type Partial2<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : Partial<T[K]> };

/** What a map row may carry: any part of the settings, the rest default. */
export type AtmosphereData = Omit<Partial2<AtmosphereSettings>, 'particles'> & {
  particles?: (Partial<ParticleSettings> & { kind: ParticleKind })[];
};

/** The renderer's settings for a map row's atmosphere (missing parts default). */
export function atmosphereFromData(data: AtmosphereData | null | undefined): AtmosphereSettings {
  const d = data ?? {};
  return {
    sun: { ...DEFAULT_ATMOSPHERE.sun, ...d.sun },
    fog: { ...DEFAULT_ATMOSPHERE.fog, ...d.fog },
    depth_of_field: { ...DEFAULT_ATMOSPHERE.depth_of_field, ...d.depth_of_field },
    shafts: { ...DEFAULT_ATMOSPHERE.shafts, ...d.shafts },
    glow: { ...DEFAULT_ATMOSPHERE.glow, ...d.glow },
    particles: (d.particles ?? []).map((p) => ({ ...DEFAULT_PARTICLE, ...p })),
    weather: { ...DEFAULT_ATMOSPHERE.weather, ...d.weather },
  };
}

/** Which effects are on. */
export function activeEffects(s: AtmosphereSettings) {
  return {
    shadows: s.sun.shadows > 0,
    shading: s.sun.shading > 0,
    fog: s.fog.density > 0 || s.fog.ground > 0,
    depthOfField: s.depth_of_field.blur > 0,
    shafts: s.shafts.intensity > 0,
    bloom: s.glow.bloom > 0,
    lights: s.glow.lights > 0,
    particles: s.particles.length > 0,
  };
}

/** Whether any effect is on; when none is, nothing of the atmosphere runs or draws. */
export function anyEffect(s: AtmosphereSettings): boolean {
  return Object.values(activeEffects(s)).some(Boolean);
}

/**
 * The direction toward the sun in world space (x east, y north, z up) for a compass
 * azimuth the light comes from and an elevation, in degrees.
 */
export function sunDirection(
  azimuth: number,
  elevation: number,
  out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
): { x: number; y: number; z: number } {
  const az = (azimuth * Math.PI) / 180;
  const el = (elevation * Math.PI) / 180;
  // Azimuth 0 is north (+y), 90 east (+x).
  out.x = Math.sin(az) * Math.cos(el);
  out.y = Math.cos(az) * Math.cos(el);
  out.z = Math.sin(el);
  return out;
}

/** #rrggbb to 0..1 sRGB channels; anything else gives the fallback. */
export function parseColour(hex: string, fallback = '#ffffff'): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex) ?? /^#([0-9a-f]{6})$/i.exec(fallback)!;
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
