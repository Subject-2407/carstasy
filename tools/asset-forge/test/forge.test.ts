import { describe, expect, it } from 'vitest';
import {
  PALETTE_HEX_SET,
  PART_CATALOGUE,
  VEHICLE_SEDAN_001,
  getPaletteColour,
  getVehicleSpriteContract,
  rgbToHex,
} from '@carstasy/game-data';
import { decodePng } from '@carstasy/asset-validator';
import { PixelCanvas } from '../src/canvas.js';
import { encodePng } from '../src/png.js';
import { buildVehicleMetadata, serializeMetadata } from '../src/metadata.js';
import {
  SEDAN_GEOMETRY,
  WHEEL_FRAME_COUNT,
  forgeSedanBodyLeft,
  forgeSedanBodyRight,
  forgeSedanSprites,
  forgeSedanWheel,
  wheelFrameTurns,
} from '../src/vehicles/sedan-001.js';

const contract = getVehicleSpriteContract('sedan');
const model = VEHICLE_SEDAN_001;

describe('PixelCanvas', () => {
  it('starts fully transparent with no colour behind it', () => {
    // A coloured-but-invisible pixel is something the validator would have to reason
    // about; not creating them is simpler than explaining them.
    const canvas = new PixelCanvas(4, 4);
    expect(canvas.opaqueCount()).toBe(0);
    expect(canvas.contentBounds()).toBeNull();
    expect(canvas.toRgba().every((byte) => byte === 0)).toBe(true);
  });

  it('only ever writes palette colours', () => {
    const canvas = new PixelCanvas(8, 8);
    canvas.fillRect(0, 0, 8, 8, 'asphalt_02');
    canvas.line(0, 0, 7, 7, 'white_02');
    canvas.fillCircle(4, 4, 2, 'light_tail_01');

    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const pixel = canvas.get(x, y);
        if (pixel === null) continue;
        expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `pixel ${x},${y}`).toBe(true);
      }
    }
  });

  it('rejects an unknown palette id rather than drawing something else', () => {
    expect(() => new PixelCanvas(2, 2).plot(0, 0, 'not_a_colour')).toThrow(/Unknown palette/);
  });

  it('clips silently outside the canvas', () => {
    const canvas = new PixelCanvas(4, 4);
    expect(() => canvas.plot(-5, -5, 'white_02')).not.toThrow();
    expect(() => canvas.fillRect(-2, -2, 20, 20, 'white_02')).not.toThrow();
    expect(canvas.opaqueCount()).toBe(16);
  });

  it('writes only binary alpha', () => {
    const canvas = new PixelCanvas(4, 4);
    canvas.fillRect(0, 0, 2, 2, 'white_02');
    const rgba = canvas.toRgba();
    for (let i = 3; i < rgba.length; i += 4) {
      expect(rgba[i] === 0 || rgba[i] === 255).toBe(true);
    }
  });

  it('outlines a shape completely and one pixel thick', () => {
    const canvas = new PixelCanvas(9, 9);
    canvas.fillRect(3, 3, 3, 3, 'bodybase_03');
    canvas.outline('ink');

    const ink = getPaletteColour('ink_00');
    /*
     * 12, not 16: the outline is 4-connected, so the four diagonal corners of the ring
     * are left clear. That is deliberate — an 8-connected outline squares off every
     * corner and turns a diagonal edge into a staircase with a fat black step at each
     * turn, which is exactly the look pixel art avoids.
     */
    let outlined = 0;
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 9; x++) {
        const pixel = canvas.get(x, y);
        if (pixel !== null && pixel.r === ink.r && pixel.g === ink.g && pixel.b === ink.b) {
          outlined++;
        }
      }
    }
    expect(outlined).toBe(12);
  });

  it('can skip the contact row, and skips the bottom rather than the top', () => {
    /*
     * The direction of this test is the point: the first implementation inverted the
     * condition and suppressed the outline along the *roof*, leaving the silhouette
     * with no top edge at all.
     */
    const canvas = new PixelCanvas(9, 9);
    canvas.fillRect(3, 3, 3, 3, 'bodybase_03');
    canvas.outline('ink', { skipContactRow: true });

    // Above the shape: outlined.
    expect(canvas.get(4, 2)).not.toBeNull();
    // Directly below the shape: not.
    expect(canvas.get(4, 6)).toBeNull();
  });

  it('mirrors exactly, so the left-facing sprite needs no artwork of its own', () => {
    const canvas = new PixelCanvas(6, 3);
    canvas.plot(0, 1, 'white_02');
    const flipped = canvas.mirrored();
    expect(flipped.get(5, 1)).not.toBeNull();
    expect(flipped.get(0, 1)).toBeNull();
    // Mirroring twice is the identity.
    expect(flipped.mirrored().toRgba()).toEqual(canvas.toRgba());
  });

  it('remaps a ramp while preserving each pixel step', () => {
    // How a paint job is applied: one drawing serves every colour (SRS 43.1).
    const canvas = new PixelCanvas(3, 1);
    canvas.plot(0, 0, 'bodybase_00');
    canvas.plot(1, 0, 'bodybase_03');
    canvas.plot(2, 0, 'bodybase_06');
    canvas.remapRamp('bodybase', 'light_tail');

    // light_tail has four steps, so the top of a seven-step ramp clamps to its last.
    expect(rgbToHex(canvas.get(0, 0)!)).toBe(getPaletteColour('light_tail_00').hex);
    expect(rgbToHex(canvas.get(1, 0)!)).toBe(getPaletteColour('light_tail_03').hex);
    expect(rgbToHex(canvas.get(2, 0)!)).toBe(getPaletteColour('light_tail_03').hex);
  });

  it('reports content bounds', () => {
    const canvas = new PixelCanvas(10, 10);
    canvas.fillRect(2, 3, 4, 5, 'white_02');
    expect(canvas.contentBounds()).toEqual({ x: 2, y: 3, width: 4, height: 5 });
  });
});

describe('encodePng', () => {
  it('round-trips through the validator’s decoder', () => {
    // The two halves of the pipeline agreeing is the thing worth testing.
    const canvas = new PixelCanvas(16, 8);
    canvas.fillRect(2, 2, 5, 4, 'stucco_02');
    canvas.line(0, 0, 15, 7, 'ink_02');

    const decoded = decodePng(encodePng(canvas.width, canvas.height, canvas.toRgba()));
    expect(decoded.width).toBe(16);
    expect(decoded.height).toBe(8);
    expect(decoded.pixels).toEqual(canvas.toRgba());
  });

  it('is byte-deterministic for identical input', () => {
    /*
     * Not a nicety. A generator whose bytes shift between runs makes every
     * regeneration look like an art change and grows the Git LFS store for nothing.
     */
    const build = () => {
      const canvas = new PixelCanvas(32, 16);
      canvas.fillRect(1, 1, 30, 14, 'concrete_02');
      canvas.fillCircle(16, 8, 5, 'foliage_03');
      return encodePng(canvas.width, canvas.height, canvas.toRgba());
    };
    expect(build()).toEqual(build());
  });

  it('rejects a pixel buffer of the wrong size', () => {
    expect(() => encodePng(4, 4, new Uint8Array(10))).toThrow(/expected/);
  });
});

describe('sedan_001 sprite set', () => {
  const sprites = forgeSedanSprites();

  it('produces the base pair and one sprite per fitted-able part', () => {
    /*
     * Not an exact list any more, and that is the point. The set is derived from the
     * catalogue: every part that declares artwork and has a mount on this car gets a
     * file, so authoring a part is a data edit and the art arrives on the next forge run.
     * Pinning the exact filenames here would have turned "add a bumper" into "add a
     * bumper and update a test", which is the coupling the whole arrangement removes.
     *
     * What is asserted instead is the shape: the base pair is always there, wheels come
     * as a six-frame rotation set, and every other entry lives under `components/` where
     * the validator and the client's asset resolver both expect to find it.
     */
    const keys = [...sprites.keys()].sort();
    expect(keys).toContain('sprites/base/body_right.png');
    expect(keys).toContain('sprites/base/body_left.png');

    const parts = keys.filter((key) => !key.startsWith('sprites/base/'));
    expect(parts.length).toBeGreaterThan(20);
    for (const key of parts) {
      expect(key, key).toMatch(/^sprites\/components\/[a-z0-9_]+\/[a-z0-9_]+\.png$/);
    }

    // Six frames of the factory steel wheel, numbered from the resting one.
    for (let frame = 1; frame <= WHEEL_FRAME_COUNT; frame++) {
      expect(keys).toContain(`sprites/components/wheel/steel_0${frame}.png`);
    }
  });

  it('gives every catalogue part with a mount on this car a sprite', () => {
    /*
     * The other half of the contract, checked from the catalogue's side: a part whose
     * artwork never got forged is a car that silently draws nothing where a bumper
     * should be, and nothing else in the build would notice.
     */
    for (const part of PART_CATALOGUE) {
      if (part.sprite === null) continue;
      const classes = part.compatibility.sizeClasses;
      if (classes !== undefined && !classes.includes('sedan')) continue;
      if (VEHICLE_SEDAN_001.sprite.attachmentPoints[part.slot] === undefined) continue;

      const expected =
        part.slot === 'wheel'
          ? `sprites/components/wheel/${part.sprite.variant}_01.png`
          : `sprites/components/${part.slot}/${part.sprite.variant}.png`;
      expect(sprites.has(expected), `${part.id} -> ${expected}`).toBe(true);
    }
  });

  it('spans a quarter turn with the wheel frames, because the rim is four-fold', () => {
    /*
     * The saving that makes pre-rendered rotation cheap enough to obey invariant 8: the
     * rim repeats every 90°, so a quarter turn is the whole visual cycle and a full turn
     * of frames would be three quarters duplicates.
     */
    expect(wheelFrameTurns(0)).toBe(0);
    expect(wheelFrameTurns(WHEEL_FRAME_COUNT)).toBe(0);
    expect(wheelFrameTurns(WHEEL_FRAME_COUNT - 1)).toBeCloseTo(0.25 - 0.25 / WHEEL_FRAME_COUNT, 10);
  });

  it('leaves the resting frame identical to the wheels baked into the body', () => {
    // The rotating overlay is drawn over the body's own wheels, so frame 0 has to match
    // them exactly or the car twitches the instant it starts moving.
    const resting = forgeSedanWheel(0);
    const body = sprites.get('sprites/base/body_right.png');
    expect(body).toBeDefined();

    const wheel = VEHICLE_SEDAN_001.sprite.wheelCentres[0] as { x: number; y: number };
    expect(resting.get(wheel.x, wheel.y)).toEqual(body?.get(wheel.x, wheel.y));
  });

  it('puts every sprite on the shared sedan canvas', () => {
    // Every part of a vehicle shares one canvas and origin, so parts compose without
    // seams and without offsets (CLAUDE.md §3).
    for (const [name, canvas] of sprites) {
      expect(canvas.width, name).toBe(contract.canvasWidth);
      expect(canvas.height, name).toBe(contract.canvasHeight);
    }
  });

  it('draws only palette colours', () => {
    for (const [name, canvas] of sprites) {
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} ${x},${y}`).toBe(true);
        }
      }
    }
  });

  it('sits the tyres exactly on the ground-contact origin', () => {
    const bounds = forgeSedanBodyRight().contentBounds();
    expect(bounds).not.toBeNull();
    const { y, height } = bounds as { y: number; height: number };
    /*
     * The lowest drawn row is the bottom of the tyres, and it lands on `originY`
     * precisely — the origin *is* the contact line, and the renderer puts it on the
     * road. Wheels are drawn after the outline pass, so nothing is outlined below them
     * and the car does not gain a dark row where it meets the surface.
     */
    expect(y + height - 1).toBe(contract.originY);
    // And the roof is inside the canvas with headroom for a spoiler or roof rack.
    expect(y).toBeGreaterThan(4);
  });

  it('matches the reference aspect ratio', () => {
    /*
     * The body's pixel size comes from the model's own metres, not from this ratio —
     * so this is a cross-check that the physical spec and the photograph describe the
     * same car, and it would catch a `bodyHeightM` typo that nothing else would.
     * 78 / 23 is 3.391 against the reference's 1655 / 486; whole pixels cannot do
     * better than that at this size.
     */
    const drawn = SEDAN_GEOMETRY.bodyPx / SEDAN_GEOMETRY.bodyHeightPx;
    expect(Math.abs(drawn - SEDAN_GEOMETRY.referenceAspect)).toBeLessThan(0.05);
  });

  it('keeps the greenhouse a third of the body, not half', () => {
    /*
     * The proportion that decides whether this is a sedan or a minivan, and the one
     * the first version got wrong: it drew the beltline at 0.42 of body height and the
     * car read as a people carrier. The reference measures 0.296 at the rear quarter
     * and 0.360 at the cowl.
     */
    const depth = (SEDAN_GEOMETRY.beltlineY - SEDAN_GEOMETRY.roof) / SEDAN_GEOMETRY.bodyHeightPx;
    expect(depth).toBeGreaterThan(0.27);
    expect(depth).toBeLessThan(0.38);
  });

  it('gives both bumpers a face rather than a one-pixel spike', () => {
    /*
     * Photographed side-on a wrapped bumper presents a single pixel of edge at this
     * scale. Drawn literally it is a spike, and it reads as a spoiler at one end and a
     * beak at the other, so both ends are squared off into short vertical faces.
     */
    const body = forgeSedanBodyRight();
    const height = (x: number): number => {
      let count = 0;
      for (let y = 0; y < body.height; y++) if (body.isOpaque(x, y)) count++;
      return count;
    };
    expect(height(SEDAN_GEOMETRY.left)).toBeGreaterThanOrEqual(4);
    expect(height(SEDAN_GEOMETRY.right)).toBeGreaterThanOrEqual(3);
  });

  it('leaves no transparent ring between a tyre and its arch', () => {
    /*
     * The arch is cut to the tyre's own radius so the tyre fills it. Cutting a pixel
     * proud leaves a gap the road shows through, and every wheel looks like it is
     * falling out of the car — which is exactly what the first tightening attempt did.
     */
    const body = forgeSedanBodyRight();
    for (const wheel of model.sprite.wheelCentres) {
      // Walk up from the wheel centre: tyre, then arch, with nothing empty between.
      let seenBody = false;
      for (let dy = 0; dy <= SEDAN_GEOMETRY.wheelRadius + 3; dy++) {
        const opaque = body.isOpaque(wheel.x, wheel.y - dy);
        if (opaque) seenBody = true;
        expect(opaque, `gap at ${wheel.x}, ${wheel.y - dy}`).toBe(true);
        if (seenBody && dy === SEDAN_GEOMETRY.wheelRadius + 3) break;
      }
    }
  });

  it('centres the body on the sprite origin', () => {
    const centre = (SEDAN_GEOMETRY.left + SEDAN_GEOMETRY.right) / 2;
    expect(Math.abs(centre - contract.originX)).toBeLessThanOrEqual(0.5);
  });

  it('draws a wheel at every declared wheel centre', () => {
    /*
     * The check that stops art and metadata drifting apart — the exact failure the
     * validator's `wheel_unbacked` rule reports from the other direction.
     */
    const body = forgeSedanBodyRight();
    for (const wheel of model.sprite.wheelCentres) {
      expect(body.isOpaque(wheel.x, wheel.y), `wheel at ${wheel.x},${wheel.y}`).toBe(true);
      // And the arch above it is bodywork, not a hole.
      expect(body.isOpaque(wheel.x, wheel.y - SEDAN_GEOMETRY.wheelRadius - 2)).toBe(true);
    }
  });

  it('spaces the wheels by the declared wheelbase', () => {
    const front = model.sprite.wheelCentres[0]!;
    const rear = model.sprite.wheelCentres[1]!;
    expect(Math.abs(front.x - rear.x)).toBe(Math.round(model.chassis.wheelbaseM * 16));
  });

  it('mirrors the left-facing sprite from the right, with no separate artwork', () => {
    expect(forgeSedanBodyLeft().toRgba()).toEqual(forgeSedanBodyRight().mirrored().toRgba());
  });

  it('draws the headlight ahead of the taillight on the right-facing sprite', () => {
    // Facing is never assumed anywhere else, so the base sprite's own orientation is
    // worth pinning down.
    const { headlight, taillight } = model.sprite.attachmentPoints;
    expect(headlight!.x).toBeGreaterThan(taillight!.x);
  });

  it('is deterministic', () => {
    expect(forgeSedanBodyRight().toRgba()).toEqual(forgeSedanBodyRight().toRgba());
  });

  it('draws a substantial car rather than a few stray pixels', () => {
    const filled = forgeSedanBodyRight().opaqueCount();
    const area = contract.canvasWidth * contract.canvasHeight;
    expect(filled).toBeGreaterThan(area * 0.15);
    expect(filled).toBeLessThan(area * 0.5);
  });
});

describe('vehicle metadata', () => {
  it('is derived from the model, so it cannot drift from the physics spec', () => {
    const document = buildVehicleMetadata(model);
    expect(document.id).toBe(model.id);
    expect(document.sprite.canvasWidth).toBe(model.sprite.canvasWidth);
    expect(document.sprite.originX).toBe(model.sprite.origin.x);
    expect(document.sprite.originY).toBe(model.sprite.origin.y);
    expect(document.sprite.wheelCentres).toEqual(
      model.sprite.wheelCentres.map((point) => ({ x: point.x, y: point.y })),
    );
  });

  it('does not repeat the physics spec', () => {
    // Duplicating the torque curve into a file nothing reads would create exactly the
    // second representation this design exists to avoid.
    const document = buildVehicleMetadata(model) as unknown as Record<string, unknown>;
    expect(document['engine']).toBeUndefined();
    expect(document['transmission']).toBeUndefined();
    expect(document['chassis']).toBeUndefined();
  });

  it('declares runtime lighting, never baked', () => {
    expect(buildVehicleMetadata(model).sprite.lighting).toBe('runtime');
  });

  it('serializes byte-stably with a trailing newline', () => {
    const once = serializeMetadata(buildVehicleMetadata(model));
    expect(once).toBe(serializeMetadata(buildVehicleMetadata(model)));
    expect(once.endsWith('\n')).toBe(true);
  });
});
