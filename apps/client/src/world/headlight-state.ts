/**
 * Headless vehicle headlight switch logic (`off` / `low` / `high`).
 *
 * By default (`override === null`) a powered vehicle follows the region's ambient night/dusk
 * lighting (`low` at night, `off` in daylight). Once the driver presses `V` (Lights On/Off)
 * or `B` (High Beam), explicit manual control takes over.
 */

export type HeadlightMode = 'off' | 'low' | 'high';

export interface VehicleHeadlightControl {
  /** `null` = automatic (follows region night/dusk); non-null = explicit player choice. */
  override: HeadlightMode | null;
}

export function createHeadlightControl(override: HeadlightMode | null = null): VehicleHeadlightControl {
  return { override };
}

/** Resolve the effective headlight mode for a vehicle given its power state and region hour. */
export function resolveHeadlightMode(
  control: Readonly<VehicleHeadlightControl>,
  powered: boolean,
  ambientLightsOn: boolean,
): HeadlightMode {
  if (!powered) return 'off';
  if (control.override !== null) return control.override;
  return ambientLightsOn ? 'low' : 'off';
}

/**
 * `V` key: toggle vehicle lights Off ↔ Low Beam (turns Off if currently in Low or High Beam).
 */
export function toggleHeadlights(
  control: Readonly<VehicleHeadlightControl>,
  powered: boolean,
  ambientLightsOn: boolean,
): VehicleHeadlightControl {
  const current =
    control.override !== null
      ? control.override
      : powered && ambientLightsOn
        ? 'low'
        : 'off';
  return { override: current === 'off' ? 'low' : 'off' };
}

/**
 * `B` key: toggle High Beam.
 * When headlights are OFF, turns them ON directly in High Beam;
 * when in Low Beam, switches to High Beam; when in High Beam, drops back to Low Beam.
 */
export function toggleHighBeam(
  control: Readonly<VehicleHeadlightControl>,
  powered: boolean,
  ambientLightsOn: boolean,
): VehicleHeadlightControl {
  const current =
    control.override !== null
      ? control.override
      : powered && ambientLightsOn
        ? 'low'
        : 'off';
  return { override: current === 'high' ? 'low' : 'high' };
}

export interface HeadlightTints {
  /** Tint applied to the volumetric forward beam cone. */
  beamTint: number;
  /** Tint applied to the compact lens halo. */
  glowTint: number;
  /** Tint applied to the asphalt road reflection (closely matched to `beamTint`). */
  poolTint: number;
}

function scaleRgb(hex: number, factor: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 0xff) * factor));
  const g = Math.min(255, Math.round(((hex >> 8) & 0xff) * factor));
  const b = Math.min(255, Math.round((hex & 0xff) * factor));
  return (r << 16) | (g << 8) | b;
}

/**
 * Derive cohesive beam, lens-halo, and asphalt-reflection tints from a single resolved
 * headlight colour so the road reflection always matches the beam's colour family (stock
 * LED, warm halogen, yellow JDM, ice-blue xenon, etc.).
 */
export function deriveHeadlightTints(beamTint: number): HeadlightTints {
  const clean = beamTint & 0xffffff;
  return {
    beamTint: clean,
    glowTint: clean,
    poolTint: scaleRgb(clean, 0.94),
  };
}
