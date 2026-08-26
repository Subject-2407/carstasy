/**
 * Emitting `metadata/vehicle.json`.
 *
 * The metadata is **generated** from the `VehicleModel` in `@carstasy/game-data`, never
 * hand-written. That is what keeps one source of truth: the spec the physics runs, the
 * geometry the generator draws to, and the file the validator checks all come from the
 * same object, so they cannot drift apart.
 *
 * The file is the interchange format for anything outside this repository — an artist
 * in Aseprite or an AI generator needs to know the canvas, the origin and where the
 * wheels go, and reading it from JSON is easier than reading TypeScript.
 */

import type { VehicleModel } from '@carstasy/shared-types';

/**
 * The document written to `assets/vehicles/<id>/metadata/vehicle.json`.
 *
 * Deliberately a *subset* of `VehicleModel`: the physics spec is not repeated here.
 * Duplicating the torque curve into a file nothing reads would create exactly the
 * second representation this design exists to avoid.
 */
export interface VehicleMetadataDocument {
  id: string;
  displayName: string;
  /** Warning to anyone who opens the file with an editor in hand. */
  generatedBy: string;
  sprite: {
    sizeClass: string;
    canvasWidth: number;
    canvasHeight: number;
    originX: number;
    originY: number;
    wheelCentres: { x: number; y: number }[];
    attachmentPoints: Record<string, { x: number; y: number }>;
    bodyBaselineY: number;
    pixelScale: number;
    /** Runtime lighting, never baked (SRS §20.1). */
    lighting: 'runtime';
    direction: 'side';
    modular: true;
  };
}

export function buildVehicleMetadata(model: VehicleModel): VehicleMetadataDocument {
  return {
    id: model.id,
    displayName: model.displayName,
    generatedBy:
      'tools/asset-forge from packages/game-data — edit the model, not this file',
    sprite: {
      sizeClass: model.sprite.sizeClass,
      canvasWidth: model.sprite.canvasWidth,
      canvasHeight: model.sprite.canvasHeight,
      originX: model.sprite.origin.x,
      originY: model.sprite.origin.y,
      wheelCentres: model.sprite.wheelCentres.map((point) => ({ x: point.x, y: point.y })),
      attachmentPoints: Object.fromEntries(
        Object.entries(model.sprite.attachmentPoints).map(([name, point]) => [
          name,
          { x: point.x, y: point.y },
        ]),
      ),
      bodyBaselineY: model.sprite.bodyBaselineY,
      pixelScale: 1,
      lighting: 'runtime',
      direction: 'side',
      modular: true,
    },
  };
}

/**
 * Serialize with a trailing newline and two-space indent.
 *
 * Byte-stable so regenerating an unchanged model produces no diff — the same reason
 * the PNG encoder avoids adaptive filtering.
 */
export function serializeMetadata(document: VehicleMetadataDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}
