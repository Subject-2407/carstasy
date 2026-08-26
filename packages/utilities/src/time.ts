/**
 * Timezone and solar-time helpers.
 *
 * Every region runs on its own local time (SRS §18.1, CLAUDE.md invariant 3), so all
 * time reasoning starts from an epoch timestamp plus an IANA timezone — never from
 * the player's device clock or locale.
 *
 * This module is deliberately numeric only. Mapping a moment to one of the eight
 * `TimeState` values is region/lighting logic and lives in `@carstasy/game-data`,
 * which is allowed to depend on `@carstasy/shared-types`; this package stays a leaf
 * with no dependencies at all.
 */

export interface ZonedTimeParts {
  year: number;
  /** 1-12. */
  month: number;
  /** 1-31. */
  day: number;
  /** 0-23. */
  hour: number;
  minute: number;
  second: number;
}

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatterCache.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partsFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

/** Throws if the runtime does not recognise the zone, so bad region data fails loudly. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Break an epoch timestamp into calendar parts in a given IANA timezone.
 *
 * Uses `Intl` rather than arithmetic on a UTC offset, so daylight saving is handled
 * by the platform's tz database instead of by us.
 */
export function getZonedTimeParts(epochMs: number, timeZone: string): ZonedTimeParts {
  const parts = partsFormatter(timeZone).formatToParts(new Date(epochMs));
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((part) => part.type === type);
    return found === undefined ? 0 : Number.parseInt(found.value, 10);
  };
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  };
}

/** Fraction through the local day, `0` at midnight and approaching `1` at 23:59:59. */
export function dayFractionOf(parts: ZonedTimeParts): number {
  return (parts.hour * 3600 + parts.minute * 60 + parts.second) / 86400;
}

/** The zone's UTC offset in minutes at this instant, positive east of Greenwich. */
export function timeZoneOffsetMinutes(epochMs: number, timeZone: string): number {
  const parts = getZonedTimeParts(epochMs, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  // Round to the minute: the formatter drops sub-second precision.
  return Math.round((asUtc - Math.floor(epochMs / 1000) * 1000) / 60000);
}

/** Epoch millis of local midnight starting the day that contains `epochMs`. */
export function startOfLocalDayEpochMs(epochMs: number, timeZone: string): number {
  const parts = getZonedTimeParts(epochMs, timeZone);
  const secondsIntoDay = parts.hour * 3600 + parts.minute * 60 + parts.second;
  return Math.floor(epochMs / 1000) * 1000 - secondsIntoDay * 1000;
}

// ---------------------------------------------------------------------------
// Solar times
// ---------------------------------------------------------------------------

export interface SunTimes {
  /** `null` during polar day or polar night. */
  sunriseEpochMs: number | null;
  sunsetEpochMs: number | null;
  /** Local solar noon. Always defined. */
  solarNoonEpochMs: number;
  /** The sun never sets on this date at this latitude. */
  alwaysDay: boolean;
  /** The sun never rises on this date at this latitude. */
  alwaysNight: boolean;
}

const DEG = Math.PI / 180;
const UNIX_EPOCH_JULIAN_DAY = 2440587.5;
/** Standard refraction-corrected solar disc altitude at sunrise/sunset. */
const SUN_ALTITUDE_DEG = -0.833;

const julianDayToEpochMs = (julianDay: number): number =>
  (julianDay - UNIX_EPOCH_JULIAN_DAY) * 86400000;

/**
 * Sunrise, sunset and solar noon for the UTC day containing `epochMs`.
 *
 * Implements the standard low-precision sunrise equation (NOAA), accurate to about a
 * minute — far beyond what a lighting blend needs. Used so a region has a plausible
 * day/night cycle without waiting on the weather provider, which supplies its own
 * sunrise/sunset in P4-T2.
 */
export function computeSunTimes(epochMs: number, latitude: number, longitude: number): SunTimes {
  const julianDate = epochMs / 86400000 + UNIX_EPOCH_JULIAN_DAY;
  const n = Math.round(julianDate - 2451545.0 + 0.0008);

  // Mean solar time at this longitude.
  const meanSolarTime = n - longitude / 360;
  const meanAnomaly = (357.5291 + 0.98560028 * meanSolarTime) % 360;
  const meanAnomalyRad = meanAnomaly * DEG;

  const equationOfCentre =
    1.9148 * Math.sin(meanAnomalyRad) +
    0.02 * Math.sin(2 * meanAnomalyRad) +
    0.0003 * Math.sin(3 * meanAnomalyRad);

  const eclipticLongitude = (meanAnomaly + equationOfCentre + 180 + 102.9372) % 360;
  const eclipticLongitudeRad = eclipticLongitude * DEG;

  const solarTransit =
    2451545.0 +
    meanSolarTime +
    0.0053 * Math.sin(meanAnomalyRad) -
    0.0069 * Math.sin(2 * eclipticLongitudeRad);

  const declinationSin = Math.sin(eclipticLongitudeRad) * Math.sin(23.4397 * DEG);
  const declinationCos = Math.cos(Math.asin(declinationSin));
  const latitudeRad = latitude * DEG;

  const hourAngleCos =
    (Math.sin(SUN_ALTITUDE_DEG * DEG) - Math.sin(latitudeRad) * declinationSin) /
    (Math.cos(latitudeRad) * declinationCos);

  const solarNoonEpochMs = julianDayToEpochMs(solarTransit);

  if (hourAngleCos < -1) {
    return { sunriseEpochMs: null, sunsetEpochMs: null, solarNoonEpochMs, alwaysDay: true, alwaysNight: false };
  }
  if (hourAngleCos > 1) {
    return { sunriseEpochMs: null, sunsetEpochMs: null, solarNoonEpochMs, alwaysDay: false, alwaysNight: true };
  }

  const hourAngle = Math.acos(hourAngleCos) / DEG;
  return {
    sunriseEpochMs: julianDayToEpochMs(solarTransit - hourAngle / 360),
    sunsetEpochMs: julianDayToEpochMs(solarTransit + hourAngle / 360),
    solarNoonEpochMs,
    alwaysDay: false,
    alwaysNight: false,
  };
}
