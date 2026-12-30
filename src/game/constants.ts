export const WORLD = {
  /** River surface elevation */
  WATER_Y: -10.5,
  /** Canyon ceiling / rim height */
  CEILING_Y: 16.5,
  /** Playable vertical bounds for bird center */
  BIRD_MIN_Y: -8.9,
  BIRD_MAX_Y: 10.6,
  /** Bird logical Z position in local chase space; world scrolls toward +Z?
   * Convention: Bird flies forward toward -Z! Increasing distance => decreasing worldZ.
   * Keeping player moving smoothly along world -Z keeps canyon curves, shadows, and fog natural. */
  CANYON_SEGMENT_LEN: 26,
  CANYON_SEGMENT_COUNT: 12,
  CANYON_HALF_WIDTH: 14.2,
  /** Base spacing between consecutive iron pipe gates */
  PIPE_BASE_SPACING: 25.5,
  /** Max spacing boost at high speeds so reaction window stays fair */
  PIPE_MAX_EXTRA_SPACING: 10.5,
  PIPE_COUNT: 9,
  /** Outer radius of painted cast-iron pipe barrel */
  PIPE_BARREL_RADIUS: 1.38,
  /** Outer radius of flared cast-iron rim mouth */
  PIPE_RIM_RADIUS: 1.92,
  /** Height of flared mouth lip */
  PIPE_RIM_HEIGHT: 0.72,
  /** Bird spherical collision radius (generous forgiving margin vs visual fluff) */
  BIRD_HIT_RADIUS: 0.56,
  /** Extra forgiveness subtracted from flared rim collision */
  PIPE_HIT_FORGIVENESS: 0.14,
} as const;

export const PHYSICS = {
  GRAVITY: -26.5,
  FLAP_VELOCITY: 9.85,
  MAX_FALL_SPEED: -18.5,
  MAX_RISE_SPEED: 12.2,
  /** Slight horizontal canyon follow curve constants */
  CURVE_AMP_1: 5.8,
  CURVE_FREQ_1: 0.0115,
  CURVE_AMP_2: 2.9,
  CURVE_FREQ_2: 0.0235,
  CURVE_PHASE_2: 1.4,
} as const;

export const PROGRESSION = {
  /** Starting forward speed (units/sec) */
  BASE_SPEED: 13.8,
  /** Asymptotic high speed ceiling (units/sec) */
  MAX_SPEED: 38.0,
  /** Soft additive rate after asymptote so it never plateaus completely */
  SPEED_RATE_K: 0.024,
  /** Initial vertical gap between upper & lower iron pipe flared rims */
  INITIAL_GAP: 6.45,
  /** Minimum playable gap floor (still ~2.9x bird diameter) */
  MIN_GAP: 3.25,
  /** Gap shrinks smoothly per score point */
  GAP_DECAY_PER_PIPE: 0.072,
  /** Exponential tail decay blend for ultra-high scores */
  GAP_CURVE_K: 0.032,
  /** Base safe center range relative to play bounds */
  GAP_CENTER_MIN: -3.2,
  GAP_CENTER_MAX: 5.0,
  /** Maximum vertical step between consecutive pipe centers */
  MAX_GAP_STEP: 4.1,
} as const;

/** Smoothly escalating forward scroll speed for a given score */
export function getFlowSpeed(score: number): number {
  const s = Math.max(0, score);
  // Smooth continuous ramp: visibly faster every few pipes, keeps creeping past 100+
  const core =
    PROGRESSION.BASE_SPEED +
    (PROGRESSION.MAX_SPEED - PROGRESSION.BASE_SPEED) *
      (1 - Math.exp(-s * PROGRESSION.SPEED_RATE_K));
  const endlessCreep = Math.min(4.5, Math.max(0, s - 60) * 0.022);
  return core + endlessCreep;
}

/** Gradually shrinking vertical gap between upper & lower iron pipes */
export function getPipeGap(score: number): number {
  const s = Math.max(0, score);
  // Combines crisp noticeable linear shrink early with smooth asymptotic tightening toward MIN_GAP
  const linearPart = PROGRESSION.INITIAL_GAP - s * PROGRESSION.GAP_DECAY_PER_PIPE;
  const expPart =
    PROGRESSION.MIN_GAP +
    (PROGRESSION.INITIAL_GAP - PROGRESSION.MIN_GAP) *
      Math.exp(-s * PROGRESSION.GAP_CURVE_K);
  const blended = linearPart * 0.4 + expPart * 0.6;
  return Math.max(PROGRESSION.MIN_GAP, blended);
}

/** Pipe Z spacing scales gently with flow speed so high-speed flow remains thrilling and fair */
export function getPipeSpacing(speed: number): number {
  const t = Math.min(
    1,
    Math.max(0, (speed - PROGRESSION.BASE_SPEED) / (PROGRESSION.MAX_SPEED - PROGRESSION.BASE_SPEED))
  );
  return WORLD.PIPE_BASE_SPACING + t * WORLD.PIPE_MAX_EXTRA_SPACING;
}

/** Deterministic canyon centerline X at any world Z coordinate */
export function canyonCenterX(z: number): number {
  return (
    Math.sin(z * PHYSICS.CURVE_FREQ_1) * PHYSICS.CURVE_AMP_1 +
    Math.sin(z * PHYSICS.CURVE_FREQ_2 + PHYSICS.CURVE_PHASE_2) * PHYSICS.CURVE_AMP_2
  );
}

/** Derivative dX/dZ of canyon curve (used for banking tangent & aligning canyon/pipe cross-sections) */
export function canyonSlopeX(z: number): number {
  return (
    Math.cos(z * PHYSICS.CURVE_FREQ_1) * PHYSICS.CURVE_AMP_1 * PHYSICS.CURVE_FREQ_1 +
    Math.cos(z * PHYSICS.CURVE_FREQ_2 + PHYSICS.CURVE_PHASE_2) *
      PHYSICS.CURVE_AMP_2 *
      PHYSICS.CURVE_FREQ_2
  );
}

/** Subtle vertical river elevation stays flat for crisp vertical Flappy readability */
export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
