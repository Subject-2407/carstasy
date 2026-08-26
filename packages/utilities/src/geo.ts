/**
 * Geographic helpers for the OSM import pipeline (P7-T1/P7-T2).
 *
 * Real-world coordinates are *contextual input* that informs a stylized world; they
 * never drive gameplay position directly (SRS §63.3). These functions exist to turn
 * imported geometry into world metres once, at bake time — not at runtime.
 */

export interface LatLon {
  latitude: number;
  longitude: number;
}

const EARTH_RADIUS_M = 6371008.8;
const DEG = Math.PI / 180;

/** Great-circle distance in metres. */
export function haversineDistanceM(a: LatLon, b: LatLon): number {
  const deltaLat = (b.latitude - a.latitude) * DEG;
  const deltaLon = (b.longitude - a.longitude) * DEG;
  const latA = a.latitude * DEG;
  const latB = b.latitude * DEG;

  const h =
    Math.sin(deltaLat / 2) ** 2 + Math.cos(latA) * Math.cos(latB) * Math.sin(deltaLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Equirectangular projection about an origin, in metres.
 *
 * Accurate enough over a city-scale corridor and, unlike Web Mercator, preserves
 * distance so imported road lengths survive the trip into world space intact.
 */
export function projectToLocalMetres(point: LatLon, origin: LatLon): { x: number; y: number } {
  const originLatRad = origin.latitude * DEG;
  return {
    x: (point.longitude - origin.longitude) * DEG * EARTH_RADIUS_M * Math.cos(originLatRad),
    // North is negative y, matching the screen-aligned downward y axis.
    y: -(point.latitude - origin.latitude) * DEG * EARTH_RADIUS_M,
  };
}

/** Inverse of {@link projectToLocalMetres}. */
export function unprojectFromLocalMetres(point: { x: number; y: number }, origin: LatLon): LatLon {
  const originLatRad = origin.latitude * DEG;
  return {
    latitude: origin.latitude - point.y / (EARTH_RADIUS_M * DEG),
    longitude: origin.longitude + point.x / (EARTH_RADIUS_M * Math.cos(originLatRad) * DEG),
  };
}
