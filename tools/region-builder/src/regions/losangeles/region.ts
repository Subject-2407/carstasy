/**
 * Los Angeles — region identity.
 *
 * Carries only what the design specification says a region owns: identity, timezone, coordinates,
 * the regional audio profile and lighting profile, and the weather query config. No
 * roads, no buildings, no parallax — that all belongs to the areas listed in `areaIds`
 * (`tools/region-builder/src/regions/losangeles/areas/*`).
 */

import type { LightingProfileEntry, Region, TimeState } from '@carstasy/shared-types';
import { TIME_STATES } from '@carstasy/shared-types';

/**
 * Lighting through the day, tuned to the sunset reference.
 *
 * Applied at runtime over neutral assets, never baked into them (invariant 7). The
 * warm end of the day is where Los Angeles is most itself, so dusk gets the strongest
 * colour and the shortest transition either side of it. Regional — every area in Los
 * Angeles shares this profile.
 */
const LIGHTING: Readonly<Record<TimeState, LightingProfileEntry>> = {
  dawn: {
    ambientColour: '#7a6a8a',
    ambientIntensity: 0.45,
    worldLightColour: '#d1704f',
    worldLightIntensity: 0.35,
    artificialLightsOn: true,
  },
  morning: {
    ambientColour: '#b8c4d6',
    ambientIntensity: 0.8,
    worldLightColour: '#ffe9c4',
    worldLightIntensity: 0.85,
    artificialLightsOn: false,
  },
  noon: {
    ambientColour: '#d6e2f0',
    ambientIntensity: 1,
    worldLightColour: '#fff6e2',
    worldLightIntensity: 1,
    artificialLightsOn: false,
  },
  afternoon: {
    ambientColour: '#ddd6c8',
    ambientIntensity: 0.92,
    worldLightColour: '#ffeec6',
    worldLightIntensity: 0.9,
    artificialLightsOn: false,
  },
  sunset: {
    ambientColour: '#c4906a',
    ambientIntensity: 0.7,
    worldLightColour: '#ec9a58',
    worldLightIntensity: 0.75,
    artificialLightsOn: true,
  },
  evening: {
    ambientColour: '#7a3a55',
    ambientIntensity: 0.4,
    worldLightColour: '#a85055',
    worldLightIntensity: 0.3,
    artificialLightsOn: true,
  },
  night: {
    ambientColour: '#2c3a52',
    ambientIntensity: 0.22,
    worldLightColour: '#4a5a7a',
    worldLightIntensity: 0.12,
    artificialLightsOn: true,
  },
  midnight: {
    ambientColour: '#1e2838',
    ambientIntensity: 0.16,
    worldLightColour: '#38455e',
    worldLightIntensity: 0.08,
    artificialLightsOn: true,
  },
};

/**
 * Los Angeles. Seven areas, listed in ring order heading +x: the six from
 * The Los Angeles layout plus `i10`, the thin freeway corridor that closes the
 * DTLA-to-Venice leg (P2A-T14). Venice faces the sea, so Santa Monica, to its north,
 * lies to its right.
 * `defaultAreaId` stays `hollywood` — it is the migrated prototype corridor and the
 * area every existing save, test and bookmark already expects to land in.
 */
export function losAngelesRegion(): Region {
  return {
    id: 'losangeles',
    name: 'Los Angeles',
    country: 'US',
    // Los Angeles is a right-hand-traffic region; it decides which kerb a
    // junction's signal heads stand on (`signalKerbFor`).
    driveSide: 'right',
    timezone: 'America/Los_Angeles',
    latitude: 34.0522,
    longitude: -118.2437,
    areaIds: ['venice', 'santa_monica', 'beverly_hills', 'sunset_strip', 'hollywood', 'dtla', 'i10'],
    defaultAreaId: 'hollywood',
    audioProfile: {
      ambienceByTimeState: Object.fromEntries(
        TIME_STATES.map((state) => [state, `sfx_env_losangeles_ambience_${state}`]),
      ) as Readonly<Record<TimeState, string>>,
      musicTrackIds: [],
      defaultAcousticZone: 'open_street',
    },
    lightingProfile: LIGHTING,
    weatherConfig: {
      latitude: 34.0522,
      longitude: -118.2437,
      // A quarter of an hour: weather does not change faster than that and a shorter
      // poll would just be load on the provider.
      pollIntervalSeconds: 900,
      transitionSeconds: 45,
    },
  };
}
