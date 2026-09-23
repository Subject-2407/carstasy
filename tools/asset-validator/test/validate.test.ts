import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { getPaletteColour, getVehicleSpriteContract } from '@carstasy/game-data';
import { validateAssets } from '../src/validate.js';
import type { ValidationReport } from '../src/types.js';
import { encodePng, makePixels, opaque, TRANSPARENT } from './helpers/make-png.js';

const SEDAN = getVehicleSpriteContract('sedan');
const BODY = getPaletteColour('bodybase_03').hex;
const TYRE = getPaletteColour('rubber_01').hex;

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'carstasy-assets-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function write(relativePath: string, contents: Uint8Array | string): Promise<void> {
  const absolute = join(root, relativePath);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, contents);
}

/**
 * A body sprite on the sedan contract, with its wheel arches cut.
 *
 * Cut, not filled — which is the shape a real one has now that a car is assembled from
 * panels and the wheels are separate rotating sprites drawn over the openings. The
 * fixture used to paint tyres into the body, and that is now precisely the defect
 * `vehicle.wheel_opening_filled` exists to report.
 */
function sedanBody(): Uint8Array {
  const { canvasWidth: w, canvasHeight: h, originY } = SEDAN;
  return encodePng(
    w,
    h,
    makePixels(w, h, (x, y) => {
      const inBody = x >= 12 && x < w - 12 && y >= originY - 24 && y <= originY - 4;
      const inArch =
        (Math.abs(x - 28) <= 7 || Math.abs(x - 100) <= 7) && y > originY - 12 && y <= originY;
      if (inArch) return TRANSPARENT;
      if (inBody) return opaque(BODY);
      return TRANSPARENT;
    }),
  );
}

function vehicleMetadata(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'vehicle_sedan_001',
    displayName: 'Test Sedan',
    sprite: {
      sizeClass: 'sedan',
      canvasWidth: SEDAN.canvasWidth,
      canvasHeight: SEDAN.canvasHeight,
      originX: SEDAN.originX,
      originY: SEDAN.originY,
      wheelCentres: [
        { x: 28, y: SEDAN.originY - 5 },
        { x: 100, y: SEDAN.originY - 5 },
      ],
      attachmentPoints: { frontBumper: { x: 8, y: 48 }, rearBumper: { x: 120, y: 48 } },
      bodyBaselineY: SEDAN.originY - 4,
      ...overrides,
    },
  });
}

const codes = (report: ValidationReport): string[] => report.issues.map((issue) => issue.code);
const errorCodes = (report: ValidationReport): string[] =>
  report.issues.filter((issue) => issue.level === 'error').map((issue) => issue.code);

describe('empty and missing trees', () => {
  it('passes on an empty asset tree', async () => {
    // CI must be green before the first asset exists.
    const report = await validateAssets({ assetsRoot: root });
    expect(report).toMatchObject({ checked: 0, errorCount: 0, ok: true });
  });

  it('passes on a missing asset tree', async () => {
    const report = await validateAssets({ assetsRoot: join(root, 'does-not-exist') });
    expect(report.ok).toBe(true);
  });

  it('ignores .gitkeep placeholders', async () => {
    await write('vehicles/.gitkeep', '');
    await write('roads/.gitkeep', '');
    const report = await validateAssets({ assetsRoot: root });
    expect(report.checked).toBe(0);
    expect(report.ok).toBe(true);
  });
});

describe('a well-formed vehicle', () => {
  beforeEach(async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write('vehicles/vehicle_sedan_001/sprites/base/body_right.png', sedanBody());
  });

  it('passes', async () => {
    const report = await validateAssets({ assetsRoot: root });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.checked).toBe(2);
  });

  it('derives the asset naming convention from the directory structure', async () => {
    // The nested layout in the asset naming convention and the flat name in the asset naming convention are the same thing.
    const report = await validateAssets({ assetsRoot: root });
    expect(report.ok).toBe(true);
  });
});

describe('a vehicle grouped under a brand folder', () => {
  it('passes identically, brand folder dropped from the id', async () => {
    await write('vehicles/touya/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write('vehicles/touya/vehicle_sedan_001/sprites/base/body_right.png', sedanBody());

    const report = await validateAssets({ assetsRoot: root });
    expect(report.issues).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.checked).toBe(2);
  });
});

describe('naming rules', () => {
  it('rejects a file outside any asset category', async () => {
    await write('nonsense/thing.png', sedanBody());
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('naming.unrecognised_path');
  });

  it('rejects capitals and spaces in path segments', async () => {
    await write('roads/Road_Asphalt.png', sedanBody());
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('naming.bad_path_segment');
  });

  it('accepts the asset naming convention UI and VFX roots', async () => {
    const tiny = encodePng(2, 2, makePixels(2, 2, () => opaque(getPaletteColour('ui_02').hex)));
    await write('UI/hud_gauge_01.png', tiny);
    await write('VFX/vfx_skid_01.png', tiny);
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toEqual([]);
  });
});

describe('pixel contracts', () => {
  it('rejects off-palette colours and names the nearest match', async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    const { canvasWidth: w, canvasHeight: h } = SEDAN;
    await write(
      'vehicles/vehicle_sedan_001/sprites/base/body_right.png',
      encodePng(w, h, makePixels(w, h, (x, y) => (x === 40 && y === 40 ? opaque('#ff00ff') : TRANSPARENT))),
    );

    const report = await validateAssets({ assetsRoot: root });
    const issue = report.issues.find((candidate) => candidate.code === 'palette.off_palette_colour');
    expect(issue).toBeDefined();
    expect(issue?.message).toContain('#ff00ff');
    expect(issue?.hint).toMatch(/Nearest palette colour is \w+_\d+/);
  });

  it('reports each off-palette colour once, not once per pixel', async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    const { canvasWidth: w, canvasHeight: h } = SEDAN;
    await write(
      'vehicles/vehicle_sedan_001/sprites/base/body_right.png',
      encodePng(w, h, makePixels(w, h, () => opaque('#ff00ff'))),
    );

    const report = await validateAssets({ assetsRoot: root });
    const paletteIssues = report.issues.filter(
      (issue) => issue.code === 'palette.off_palette_colour',
    );
    expect(paletteIssues).toHaveLength(1);
    expect(paletteIssues[0]?.message).toContain(`${w * h} pixel(s)`);
  });

  it('rejects anti-aliased edges', async () => {
    const { canvasWidth: w, canvasHeight: h } = SEDAN;
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write(
      'vehicles/vehicle_sedan_001/sprites/base/body_right.png',
      encodePng(
        w,
        h,
        makePixels(w, h, (x, y) => (x === 40 && y === 40 ? { ...opaque(BODY), a: 128 } : TRANSPARENT)),
      ),
    );

    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('sprite.soft_alpha');
  });

  it('honours an allowSoftAlpha exemption', async () => {
    const tiny = encodePng(2, 2, makePixels(2, 2, () => ({ ...opaque(getPaletteColour('smoke_02').hex), a: 128 })));
    await write('VFX/vfx_smear_01.png', tiny);

    const report = await validateAssets({
      assetsRoot: root,
      config: { allowSoftAlpha: ['VFX/**'] },
    });
    expect(errorCodes(report)).not.toContain('sprite.soft_alpha');
  });

  it('rejects a fully transparent sprite', async () => {
    const { canvasWidth: w, canvasHeight: h } = SEDAN;
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write(
      'vehicles/vehicle_sedan_001/sprites/base/body_right.png',
      encodePng(w, h, makePixels(w, h, () => TRANSPARENT)),
    );

    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('sprite.fully_transparent');
  });

  it('reports an unreadable sprite without aborting the rest of the run', async () => {
    await write('roads/road_broken.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
    await write('roads/road_asphalt_lane_01.png', encodePng(2, 2, makePixels(2, 2, () => opaque('#ff00ff'))));

    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('sprite.unreadable');
    // The second file was still checked.
    expect(errorCodes(report)).toContain('palette.off_palette_colour');
  });
});

describe('vehicle canvas contract', () => {
  it('rejects a canvas that is not the size class contract', async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write(
      'vehicles/vehicle_sedan_001/sprites/base/body_right.png',
      encodePng(120, 60, makePixels(120, 60, () => opaque(BODY))),
    );

    const report = await validateAssets({ assetsRoot: root });
    const issue = report.issues.find((candidate) => candidate.code === 'vehicle.canvas_mismatch');
    expect(issue?.message).toContain('120x60');
    expect(issue?.message).toContain('512x256');
  });

  it('holds modular parts to the same canvas as the body', async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', vehicleMetadata());
    await write('vehicles/vehicle_sedan_001/sprites/base/body_right.png', sedanBody());
    // A spoiler drawn on its own tight canvas would not compose without seams.
    await write(
      'vehicles/vehicle_sedan_001/sprites/components/spoiler/spoiler_01.png',
      encodePng(32, 16, makePixels(32, 16, () => opaque(BODY))),
    );

    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('vehicle.canvas_mismatch');
  });

  it('rejects a vehicle sprite with no metadata', async () => {
    await write('vehicles/vehicle_sedan_001/sprites/base/body_right.png', sedanBody());
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('vehicle.missing_metadata');
  });

  it('warns when a panel paints over a wheel opening', async () => {
    /*
     * The classic drift, seen from the side that still exists: a panel is redrawn or
     * aligned to the wrong origin and fills the arch, and the car renders with its
     * wheels hidden behind its own bodywork. Moving the declared centres into the
     * middle of the slab is the same failure as drawing the slab over the centres.
     */
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      vehicleMetadata({
        wheelCentres: [
          { x: 60, y: SEDAN.originY - 12 },
          { x: 70, y: SEDAN.originY - 12 },
        ],
      }),
    );
    await write('vehicles/vehicle_sedan_001/sprites/components/door/stock.png', sedanBody());

    const report = await validateAssets({ assetsRoot: root });
    expect(codes(report)).toContain('vehicle.wheel_opening_filled');
    // A warning, not an error: it does not fail the build.
    expect(report.ok).toBe(true);
  });
});

describe('vehicle metadata', () => {
  it('rejects a canvas that disagrees with its declared size class', async () => {
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      vehicleMetadata({ canvasWidth: 100 }),
    );
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.contract_mismatch');
  });

  it('rejects an unknown size class', async () => {
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      vehicleMetadata({ sizeClass: 'limousine' }),
    );
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.bad_size_class');
  });

  it('rejects an id that disagrees with its directory', async () => {
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      JSON.stringify({
        id: 'vehicle_sedan_999',
        displayName: 'Mismatched',
        sprite: JSON.parse(vehicleMetadata()).sprite,
      }),
    );
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.id_mismatch');
  });

  it('rejects attachment points outside the canvas or off whole pixels', async () => {
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      vehicleMetadata({
        attachmentPoints: { frontBumper: { x: 999, y: 48 }, spoiler: { x: 60.5, y: 20 } },
      }),
    );
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.point_outside_canvas');
    expect(errorCodes(report)).toContain('metadata.fractional_point');
  });

  it('rejects wheel centres below the ground line', async () => {
    await write(
      'vehicles/vehicle_sedan_001/metadata/vehicle.json',
      vehicleMetadata({
        wheelCentres: [
          { x: 28, y: SEDAN.originY + 4 },
          { x: 100, y: SEDAN.originY - 5 },
        ],
      }),
    );
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.wheel_below_ground');
  });

  it('reports malformed JSON without crashing', async () => {
    await write('vehicles/vehicle_sedan_001/metadata/vehicle.json', '{ not json');
    const report = await validateAssets({ assetsRoot: root });
    expect(errorCodes(report)).toContain('metadata.invalid_json');
  });
});
