/**
 * GLSL shared by every material the atmosphere reaches (tiles, sprites, particles, lights
 * and the screen passes), so fog, sun and glow agree everywhere: a sprite is never left
 * unfogged on fogged ground. Materials include `ATMOSPHERE_PARS` and use its functions
 * inside `#ifdef ATMOSPHERE`; without the define they compile exactly as before.
 *
 * World space: x east, y north, z up, in map pixels (space.ts).
 */
export const ATMOSPHERE_PARS = /* glsl */ `
#ifdef ATMOSPHERE
uniform float atmoTime;
uniform vec3 atmoFogColor;
// x: density per pixel of view depth, y: start (pixels past the focus), z: most fog, w: ground mist
uniform vec4 atmoFog;
// x: 1 / height falloff in pixels (0: even), y: wisps, z: focus depth in pixels, w: fog on (0 or 1)
uniform vec4 atmoFog2;
// Toward the sun.
uniform vec3 atmoSun;
// x: wall shading, y: shadow strength, z: glow boost for bloom, w: object lights
uniform vec4 atmoSunParams;
// x: the map's base ground height (px), y and z: the map's width and depth (px; 0: no map)
uniform vec4 atmoMap;
uniform vec3 atmoShadowColor;
uniform vec3 atmoShaftColor;

float atmoHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float atmoNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(atmoHash(i), atmoHash(i + vec2(1.0, 0.0)), u.x),
    mix(atmoHash(i + vec2(0.0, 1.0)), atmoHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

/**
 * Fog at a world point seen at a view depth: distance fog and ground mist, thinning with
 * height above the map's base ground (not above zero, so a raised map fogs the same).
 */
float atmoFogAt(vec3 world, float viewDepth) {
  if (atmoFog2.w < 0.5) return 0.0;
  float d = max(0.0, viewDepth - atmoFog2.z - atmoFog.y);
  float f = 1.0 - exp(-atmoFog.x * d) + atmoFog.w;
  if (atmoFog2.x > 0.0) f *= exp(-max(world.z - atmoMap.x, 0.0) * atmoFog2.x);
  if (atmoFog2.y > 0.0) {
    float n = atmoNoise(world.xy / 160.0 + vec2(atmoTime * 0.05, atmoTime * 0.02));
    f *= 1.0 + atmoFog2.y * (n - 0.5) * 0.9;
  }
  return clamp(f, 0.0, atmoFog.z);
}

/** How much a colour glows: an emissive weight lights its bright pixels only (amber too). */
float atmoEmission(vec3 rgb, float weight) {
  return weight * smoothstep(0.2, 0.7, max(rgb.r, max(rgb.g, rgb.b)));
}

/** Fog, then glow: emissive pixels keep their colour and, with bloom, go over 1. */
vec3 atmoFinish(vec3 lit, vec3 raw, float fog, float emission) {
  lit = mix(lit, atmoFogColor, fog);
  return mix(lit, raw * (1.0 + emission * atmoSunParams.z), min(emission, 1.0));
}

#ifdef SUN_SHADOWS
uniform highp sampler2DShadow atmoShadowMap;
uniform mat4 atmoShadowMatrix;
// x: texel size, y: filter radius in texels, z: depth bias
uniform vec4 atmoShadowParams;

const vec2 ATMO_DISK[8] = vec2[8](
  vec2(0.2500, 0.0000), vec2(-0.3203, 0.2934), vec2(0.0438, -0.5574), vec2(0.3971, 0.5179),
  vec2(-0.7432, -0.1305), vec2(0.6895, -0.4337), vec2(-0.2063, 0.8792), vec2(-0.4808, -0.8302)
);

/** How much sun a world point loses to cast shadows: 0 in full sun, 1 in shadow. */
float atmoShadowAt(vec3 world, int taps) {
  vec4 p = atmoShadowMatrix * vec4(world, 1.0);
  if (p.x <= 0.0 || p.x >= 1.0 || p.y <= 0.0 || p.y >= 1.0 || p.z >= 1.0) return 0.0;
  float r = atmoShadowParams.x * atmoShadowParams.y;
  float z = p.z - atmoShadowParams.z;
  float lit = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= taps) break;
    lit += texture(atmoShadowMap, vec3(p.xy + ATMO_DISK[i] * r, z));
  }
  return 1.0 - lit / float(taps);
}
#endif
#endif
`;

/**
 * A lit surface (tiles, walls): sun shading by the face normal, cast shadows, fog and glow.
 * `world` and `n` are the fragment's world position and normal.
 */
export const ATMOSPHERE_SURFACE = /* glsl */ `
#ifdef ATMOSPHERE
vec3 atmoSurface(vec3 raw, vec3 world, vec3 n, float fog, float glow) {
  vec3 lit = raw;
  if (atmoSunParams.x > 0.0) {
    // 1 for flat ground; faces turned from the sun drop to half.
    float k = clamp(dot(n, atmoSun) / max(atmoSun.z, 0.2), 0.0, 1.0);
    lit *= mix(1.0, 0.5 + 0.5 * k, atmoSunParams.x);
  }
  #ifdef SUN_SHADOWS
  // Offset along the normal so a surface never shadows itself.
  float s = atmoShadowAt(world + n * 2.5, 8);
  lit = mix(lit, atmoShadowColor, s * atmoSunParams.y);
  #endif
  return atmoFinish(lit, raw, fog, atmoEmission(raw, glow));
}
#endif
`;
