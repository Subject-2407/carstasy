/**
 * Reading and checking `metadata/vehicle.json`.
 *
 * A vehicle's canvas, origin, wheel centres and attachment points are declared here
 * and are what every modular part is validated against (CLAUDE.md §3). Hand-written
 * checks rather than a schema library: the validator is the thing that must not
 * acquire dependencies, and the shape is small and stable.
 */

import { VEHICLE_SIZE_CLASSES } from '@carstasy/shared-types';
import type { VehicleSizeClass } from '@carstasy/shared-types';
import { getVehicleSpriteContract } from '@carstasy/game-data';

export interface VehicleSpriteMetadata {
  sizeClass: VehicleSizeClass;
  canvasWidth: number;
  canvasHeight: number;
  originX: number;
  originY: number;
  wheelCentres: { x: number; y: number }[];
  attachmentPoints: Record<string, { x: number; y: number }>;
  bodyBaselineY: number;
}

export interface VehicleMetadata {
  id: string;
  displayName: string;
  sprite: VehicleSpriteMetadata;
}

export interface MetadataProblem {
  code: string;
  message: string;
  hint?: string;
}

function isPoint(value: unknown): value is { x: number; y: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    Number.isFinite((value as { x: unknown }).x) &&
    Number.isFinite((value as { y: unknown }).y)
  );
}

/**
 * Parse and check a vehicle metadata document.
 *
 * Returns the metadata when it is structurally sound plus every problem found; a
 * document with problems still yields what could be read, so downstream rules can
 * report alignment errors in the same run instead of over several fix-and-rerun
 * cycles.
 */
export function parseVehicleMetadata(raw: unknown): {
  metadata: VehicleMetadata | null;
  problems: MetadataProblem[];
} {
  const problems: MetadataProblem[] = [];
  const fail = (code: string, message: string, hint?: string): void => {
    problems.push(hint === undefined ? { code, message } : { code, message, hint });
  };

  if (typeof raw !== 'object' || raw === null) {
    fail('metadata.not_object', 'vehicle.json must contain a JSON object');
    return { metadata: null, problems };
  }

  const document = raw as Record<string, unknown>;
  const id = document['id'];
  const displayName = document['displayName'];
  const sprite = document['sprite'];

  if (typeof id !== 'string' || id.length === 0) {
    fail('metadata.missing_id', 'vehicle.json is missing a string "id"');
  }
  if (typeof displayName !== 'string' || displayName.length === 0) {
    fail('metadata.missing_display_name', 'vehicle.json is missing a string "displayName"');
  }
  if (typeof sprite !== 'object' || sprite === null) {
    fail('metadata.missing_sprite', 'vehicle.json is missing a "sprite" object');
    return { metadata: null, problems };
  }

  const spriteDocument = sprite as Record<string, unknown>;
  const sizeClass = spriteDocument['sizeClass'];

  if (typeof sizeClass !== 'string' || !VEHICLE_SIZE_CLASSES.includes(sizeClass as VehicleSizeClass)) {
    fail(
      'metadata.bad_size_class',
      `sprite.sizeClass must be one of ${VEHICLE_SIZE_CLASSES.join(', ')}, got ${JSON.stringify(sizeClass)}`,
    );
    return { metadata: null, problems };
  }

  const contract = getVehicleSpriteContract(sizeClass as VehicleSizeClass);

  const numberField = (name: string, fallback: number): number => {
    const value = spriteDocument[name];
    if (!Number.isFinite(value)) {
      fail('metadata.missing_field', `sprite.${name} must be a number`);
      return fallback;
    }
    return value as number;
  };

  const canvasWidth = numberField('canvasWidth', contract.canvasWidth);
  const canvasHeight = numberField('canvasHeight', contract.canvasHeight);
  const originX = numberField('originX', contract.originX);
  const originY = numberField('originY', contract.originY);
  const bodyBaselineY = numberField('bodyBaselineY', contract.originY);

  const rawWheels = spriteDocument['wheelCentres'];
  const wheelCentres: { x: number; y: number }[] = [];
  if (!Array.isArray(rawWheels) || rawWheels.length < 2) {
    fail('metadata.bad_wheels', 'sprite.wheelCentres must be an array of at least two points');
  } else {
    for (const [index, wheel] of rawWheels.entries()) {
      if (!isPoint(wheel)) {
        fail('metadata.bad_wheels', `sprite.wheelCentres[${index}] must be {x, y}`);
        continue;
      }
      wheelCentres.push({ x: wheel.x, y: wheel.y });
    }
  }

  const rawAttachments = spriteDocument['attachmentPoints'];
  const attachmentPoints: Record<string, { x: number; y: number }> = {};
  if (typeof rawAttachments !== 'object' || rawAttachments === null) {
    fail('metadata.bad_attachments', 'sprite.attachmentPoints must be an object of named points');
  } else {
    for (const [name, point] of Object.entries(rawAttachments)) {
      if (!isPoint(point)) {
        fail('metadata.bad_attachments', `sprite.attachmentPoints.${name} must be {x, y}`);
        continue;
      }
      attachmentPoints[name] = { x: point.x, y: point.y };
    }
  }

  const metadata: VehicleMetadata = {
    id: typeof id === 'string' ? id : '',
    displayName: typeof displayName === 'string' ? displayName : '',
    sprite: {
      sizeClass: sizeClass as VehicleSizeClass,
      canvasWidth,
      canvasHeight,
      originX,
      originY,
      wheelCentres,
      attachmentPoints,
      bodyBaselineY,
    },
  };

  checkAgainstContract(metadata, problems);
  return { metadata, problems };
}

/**
 * Cross-check declared geometry against the canonical size-class contract.
 *
 * A part that does not align is a build failure, not an art note (CLAUDE.md §3), so
 * these are errors even though the file itself is valid JSON.
 */
function checkAgainstContract(metadata: VehicleMetadata, problems: MetadataProblem[]): void {
  const { sprite } = metadata;
  const contract = getVehicleSpriteContract(sprite.sizeClass);

  const mismatch = (field: string, actual: number, expected: number): void => {
    if (actual !== expected) {
      problems.push({
        code: 'metadata.contract_mismatch',
        message: `sprite.${field} is ${actual}, but the ${sprite.sizeClass} contract requires ${expected}`,
        hint: `Every vehicle and every part in size class "${sprite.sizeClass}" shares one canvas and origin.`,
      });
    }
  };

  mismatch('canvasWidth', sprite.canvasWidth, contract.canvasWidth);
  mismatch('canvasHeight', sprite.canvasHeight, contract.canvasHeight);
  mismatch('originX', sprite.originX, contract.originX);
  mismatch('originY', sprite.originY, contract.originY);

  const inCanvas = (name: string, point: { x: number; y: number }): void => {
    if (point.x < 0 || point.x >= sprite.canvasWidth || point.y < 0 || point.y >= sprite.canvasHeight) {
      problems.push({
        code: 'metadata.point_outside_canvas',
        message: `${name} at (${point.x}, ${point.y}) is outside the ${sprite.canvasWidth}x${sprite.canvasHeight} canvas`,
      });
    }
    if (!Number.isInteger(point.x) || !Number.isInteger(point.y)) {
      problems.push({
        code: 'metadata.fractional_point',
        message: `${name} at (${point.x}, ${point.y}) is not on a whole pixel`,
        hint: 'Attachment geometry must be integral, or composed parts land on half pixels.',
      });
    }
  };

  sprite.wheelCentres.forEach((wheel, index) => inCanvas(`wheelCentres[${index}]`, wheel));
  for (const [name, point] of Object.entries(sprite.attachmentPoints)) {
    inCanvas(`attachmentPoints.${name}`, point);
  }

  // Wheels sit on the ground, so their centres are one radius above the origin line.
  for (const [index, wheel] of sprite.wheelCentres.entries()) {
    if (wheel.y > sprite.originY) {
      problems.push({
        code: 'metadata.wheel_below_ground',
        message: `wheelCentres[${index}].y is ${wheel.y}, below the ground line at originY ${sprite.originY}`,
        hint: 'The origin sits at the tyre contact line; wheel centres are above it.',
      });
    }
  }

  if (sprite.bodyBaselineY > sprite.originY) {
    problems.push({
      code: 'metadata.baseline_below_ground',
      message: `sprite.bodyBaselineY (${sprite.bodyBaselineY}) is below the ground line (${sprite.originY})`,
    });
  }
}
