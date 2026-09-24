import { describe, expect, it } from 'vitest';
import {
  AVATAR_SHADOW_CONTRACT,
  PALETTE_HEX_SET,
  PART_CATALOGUE,
  SEDAN_001_STOCK_PARTS,
  PIXELS_PER_METER,
  VEHICLE_SEDAN_001,
  getPart,
  getPartSlotInfo,
  getPaletteColour,
  PartSlotGroup,
  getVehicleSpriteContract,
  rgbToHex,
} from '@carstasy/game-data';
import type { PartSlot } from '@carstasy/shared-types';
import { decodePng } from '@carstasy/asset-validator';
import { PixelCanvas } from '../src/canvas.js';
import { forgeAvatarSet, forgeAvatarShadow } from '../src/avatars/avatar-shadow.js';
import { encodePng } from '../src/png.js';
import { buildVehicleMetadata, serializeMetadata } from '../src/metadata.js';
import {
  SEDAN_GEOMETRY,
  SEDAN_PANEL_SLOTS,
  SHADOW_CANVAS,
  assembleSedanBody,
  forgeSedanBackdrop,
  forgeSedanBodyDrawing,
  forgeSedanCabin,
  forgeSedanPanels,
  forgeSedanShadow,
  forgeSedanSprites,
  forgeSedanWheel,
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

    const decoded = decodePng(encodePng(canvas.pixelWidth, canvas.pixelHeight, canvas.toRgba()));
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
      return encodePng(canvas.pixelWidth, canvas.pixelHeight, canvas.toRgba());
    };
    expect(build()).toEqual(build());
  });

  it('rejects a pixel buffer of the wrong size', () => {
    expect(() => encodePng(4, 4, new Uint8Array(10))).toThrow(/expected/);
  });
});

describe('sedan_001 sprite set', () => {
  const sprites = forgeSedanSprites();
  const panels = forgeSedanPanels();

  it('cuts one panel per slot the car has, and nothing it does not', () => {
    /*
     * Derived from the bake rather than listed here. The set of panels *is* the cut, so
     * a list in the test would be a second copy of the answer that could disagree with
     * the first.
     */
    const paths = [...sprites.keys()].sort();
    /*
     * Named by the *loadout's* variant, not by the word "stock". Every panel's factory
     * part is the `stock` variant and the factory wheel is `steel`, because a rim is
     * named after what it is made of. Hardcoding `stock.png` here is what let the forge
     * write a wheel the renderer would never ask for.
     */
    const stockFile = (slot: string): string => {
      const id = SEDAN_001_STOCK_PARTS[slot as keyof typeof SEDAN_001_STOCK_PARTS];
      return (getPart(id as string).sprite as { variant: string }).variant;
    };
    for (const slot of SEDAN_PANEL_SLOTS) {
      expect(paths).toContain(`sprites/components/${slot}/${stockFile(slot)}.png`);
    }
    expect(paths).toContain(`sprites/components/wheel/${stockFile('wheel')}.png`);
    expect(paths).toContain('sprites/base/shadow.png');
    expect(paths).toContain('sprites/base/backdrop.png');
  });

  it('ships no base body sprite, because the panels are the car', () => {
    expect([...sprites.keys()]).not.toContain('sprites/base/body_right.png');
  });

  it('ships no aftermarket bodywork, because none has been drawn for this cut', () => {
    /*
     * The model declares `modifiableGroups: ['performance']` for exactly this reason. A
     * panel replacing a cut panel has to fill the same region of the same silhouette; a
     * bumper drawn for the old procedural body would leave a hole. Art and data have to
     * say the same thing, so the test checks both ends.
     *
     * The performance fittings are the exception and the reason the rule is written as
     * "nothing outside the modifiable group" rather than "nothing but stock": an
     * exhaust tip, a rotor and a blower are *additions* over the bodywork, not
     * replacements of a piece of it, and they are the one group this car accepts.
     */
    for (const path of sprites.keys()) {
      const slot = /components\/([^/]+)\//.exec(path)?.[1];
      if (slot === undefined) continue;
      const stock = SEDAN_001_STOCK_PARTS[slot as keyof typeof SEDAN_001_STOCK_PARTS];
      // A slot can have a factory part with no artwork at all — the stock brakes are
      // invisible behind the rim — so the sprite is optional here.
      const stockSprite = stock === undefined ? null : getPart(stock).sprite;
      const isStock = stockSprite !== null && path.endsWith(`/${stockSprite.variant}.png`);
      if (isStock) continue;
      expect(getPartSlotInfo(slot as PartSlot).group).toBe(PartSlotGroup.Performance);
    }
    expect(model.modifiableGroups).toEqual(['performance']);
  });

  it('draws every part the car will actually accept', () => {
    /*
     * The one that would have caught the green squares. A slot in a modifiable group
     * whose catalogue part declares a sprite has to have that sprite drawn, or fitting
     * it puts Phaser's missing texture on the car.
     */
    const paths = new Set(sprites.keys());
    for (const part of PART_CATALOGUE) {
      if (part.sprite === null) continue;
      if (model.sprite.attachmentPoints[part.slot] === undefined) continue;
      if (!(model.modifiableGroups ?? []).includes(getPartSlotInfo(part.slot).group)) continue;
      expect(paths).toContain(`sprites/components/${part.slot}/${part.sprite.variant}.png`);
    }
  });

  it('reassembles the whole car from its panels, pixel for pixel', () => {
    /*
     * The guarantee the panel model rests on, and the reason panels are *cut* rather
     * than drawn. Eleven independently-drawn panels have to agree about a light source,
     * a beltline, a character line and a paint ramp, and they will not; slicing one
     * coherent drawing makes disagreement structurally impossible. Checked, not asserted.
     */
    const master = forgeSedanBodyDrawing();
    const stamped = assembleSedanBody(panels);
    let differences = 0;
    for (let y = 0; y < master.height; y++) {
      for (let x = 0; x < master.width; x++) {
        const a = master.get(x, y);
        const b = stamped.get(x, y);
        if (a === null && b === null) continue;
        if (a === null || b === null || a.r !== b.r || a.g !== b.g || a.b !== b.b) differences++;
      }
    }
    expect(differences).toBe(0);
  });

  it('gives every pixel of the car exactly one owner', () => {
    const seen = new Set<string>();
    for (const panel of panels.values()) {
      for (let y = 0; y < panel.height; y++) {
        for (let x = 0; x < panel.width; x++) {
          if (!panel.isOpaque(x, y)) continue;
          const key = `${x},${y}`;
          expect(seen.has(key)).toBe(false);
          seen.add(key);
        }
      }
    }
    expect(seen.size).toBe(forgeSedanBodyDrawing().opaqueCount());
  });

  it('gives every panel a meaningful share of the car', () => {
    for (const [slot, panel] of panels) {
      expect(panel.opaqueCount()).toBeGreaterThan(80);
    }
  });

  it('puts every sprite on the shared sedan canvas, except the wheel and the shadow', () => {
    for (const [path, canvas] of sprites) {
      if (path.includes('/wheel/')) {
        expect(canvas.width).toBe(contract.wheelCanvas);
        expect(canvas.height).toBe(contract.wheelCanvas);
        continue;
      }
      if (path.endsWith('shadow.png')) {
        expect(canvas.width).toBe(SHADOW_CANVAS.width);
        expect(canvas.height).toBe(SHADOW_CANVAS.height);
        continue;
      }
      expect(canvas.width).toBe(contract.canvasWidth);
      expect(canvas.height).toBe(contract.canvasHeight);
    }
  });

  it('draws only palette colours', () => {
    for (const [path, canvas] of sprites) {
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel))).toBe(true);
        }
      }
    }
  });

  it('centres the wheel on its own canvas, because the runtime rotates it', () => {
    /*
     * A sprite rotates about its own origin. A wheel drawn at its axle position on the
     * shared canvas would orbit the car rather than spin, which is the whole reason it
     * is the one part with a canvas of its own.
     */
    const wheel = forgeSedanWheel();
    const bounds = wheel.contentBounds();
    expect(bounds).not.toBeNull();
    const { x, y, width, height } = bounds as { x: number; y: number; width: number; height: number };
    expect(Math.abs(x + width / 2 - wheel.width / 2)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(y + height / 2 - wheel.height / 2)).toBeLessThanOrEqual(0.5);
    expect(width).toBe(SEDAN_GEOMETRY.tyreRadius * 2);
  });

  it('survives being rotated, which is the whole reason it is its own sprite', () => {
    const wheel = forgeSedanWheel();
    const before = wheel.opaqueCount();
    for (const degrees of [6, 12, 18, 24, 30]) {
      const turned = wheel.rotated(degrees);
      expect(turned.width).toBe(wheel.width);
      // A nearest-neighbour rotation of a disc keeps its area to within a few percent.
      expect(Math.abs(turned.opaqueCount() - before) / before).toBeLessThan(0.08);
    }
  });

  it('sits the tyres exactly on the ground-contact origin', () => {
    /*
     * The origin is the contact *line*, not the last row of rubber: a line sits between
     * two rows of pixels, and the road surface occupies the row below it. So the tyre's
     * lowest pixel is `originY - 1` and the asphalt starts at `originY`, which is what
     * makes the car stand on the road rather than one pixel into it.
     */
    const wheel = forgeSedanWheel();
    const bounds = wheel.contentBounds() as { y: number; height: number };
    const half = Math.floor(wheel.height / 2);
    for (const centre of model.sprite.wheelCentres) {
      const lowest = centre.y - half + bounds.y + bounds.height - 1;
      expect(lowest).toBe(contract.originY - 1);
    }
  });

  it('spaces the wheels by the declared wheelbase', () => {
    const [front, rear] = model.sprite.wheelCentres as readonly { x: number }[] as [{ x: number }, { x: number }];
    const wheelbaseM = Math.abs(front.x - rear.x) / PIXELS_PER_METER;
    expect(wheelbaseM).toBeCloseTo(model.chassis.wheelbaseM, 1);
  });

  it('casts a shadow that spans the car and sits on the ground line', () => {
    const shadow = forgeSedanShadow();
    const bounds = shadow.contentBounds() as { x: number; width: number; y: number; height: number };
    const bodyPx = SEDAN_GEOMETRY.bodyRight - SEDAN_GEOMETRY.bodyLeft + 1;
    expect(bounds.width).toBeGreaterThan(bodyPx * 0.75);
    expect(bounds.width).toBeLessThanOrEqual(shadow.width);
    // Anchored at the bottom so the ellipse sits *under* the car rather than below it.
    expect(bounds.y + bounds.height - 1).toBeLessThanOrEqual(SHADOW_CANVAS.originY);
  });

  it('matches the reference, which is 312 px of car at 64 px/m', () => {
    const bodyPx = SEDAN_GEOMETRY.bodyRight - SEDAN_GEOMETRY.bodyLeft + 1;
    expect(bodyPx).toBe(Math.round(model.chassis.bodyLengthM * PIXELS_PER_METER));
    const heightPx = SEDAN_GEOMETRY.bodyBottom - SEDAN_GEOMETRY.bodyTop + 1;
    expect(heightPx / bodyPx).toBeCloseTo(0.27, 1);
  });

  it('leaves the wheel openings open, and fills them from the backdrop', () => {
    /*
     * The arches are *holes*. Nothing dark is drawn into a panel — six versions tried
     * and every one left a few pixels where a straight edge met a round one and the
     * street showed through the car — so what fills them is one sprite under the whole
     * stack. It has to cover every pixel of the opening and none outside the car.
     */
    const master = forgeSedanBodyDrawing();
    const backdrop = forgeSedanBackdrop();
    let holes = 0;
    for (const centre of model.sprite.wheelCentres) {
      for (let dy = -SEDAN_GEOMETRY.tyreRadius; dy <= SEDAN_GEOMETRY.tyreRadius; dy++) {
        for (let dx = -SEDAN_GEOMETRY.tyreRadius; dx <= SEDAN_GEOMETRY.tyreRadius; dx++) {
          if (dx * dx + dy * dy > SEDAN_GEOMETRY.tyreRadius ** 2) continue;
          const x = centre.x + dx;
          const y = centre.y + dy;
          if (!master.isOpaque(x, y) && !backdrop.isOpaque(x, y)) holes++;
        }
      }
    }
    expect(holes).toBe(0);
    for (let y = 0; y < backdrop.height; y++) {
      for (let x = 0; x < backdrop.width; x++) {
        if (!backdrop.isOpaque(x, y)) continue;
        expect(x).toBeGreaterThanOrEqual(SEDAN_GEOMETRY.bodyLeft - 2);
        expect(x).toBeLessThanOrEqual(SEDAN_GEOMETRY.bodyRight + 2);
        expect(y).toBeGreaterThanOrEqual(SEDAN_GEOMETRY.bodyTop - 2);
        expect(y).toBeLessThanOrEqual(contract.originY);
      }
    }
  });

  it('leaves the glass open, so the cabin, the people in it and the street beyond show through', () => {
    /*
     * The backdrop used to fill the windows as a flat dark cabin, and the glass was a grey
     * sheet over a black one. Now it has a hole wherever there is glass: not one backdrop
     * pixel may sit under a window pixel.
     */
    const glass = panels.get('window') as PixelCanvas;
    const backdrop = forgeSedanBackdrop();
    let covered = 0;
    let glassPixels = 0;
    for (let y = 0; y < glass.height; y++) {
      for (let x = 0; x < glass.width; x++) {
        if (!glass.isOpaque(x, y)) continue;
        glassPixels++;
        if (backdrop.isOpaque(x, y)) covered++;
      }
    }
    expect(glassPixels).toBeGreaterThan(1000);
    expect(covered).toBe(0);
  });

  it('seats its occupants inside the car, and draws the cabin inside its silhouette', () => {
    const master = forgeSedanBodyDrawing();
    for (const [role, seat] of Object.entries(model.sprite.seatPoints ?? {})) {
      expect(master.isOpaque(seat.x, seat.y), role).toBe(true);
    }
    const cabin = forgeSedanCabin();
    const bounds = cabin.contentBounds();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(SEDAN_GEOMETRY.bodyLeft);
    expect(bounds!.x + bounds!.width - 1).toBeLessThanOrEqual(SEDAN_GEOMETRY.bodyRight);
    expect(bounds!.y).toBeGreaterThanOrEqual(SEDAN_GEOMETRY.bodyTop);
  });

  it('draws the headlight ahead of the taillight on the right-facing sprite', () => {
    const head = (panels.get('headlight') as PixelCanvas).contentBounds() as { x: number };
    const tail = (panels.get('taillight') as PixelCanvas).contentBounds() as { x: number };
    expect(head.x).toBeGreaterThan(tail.x);
  });

  it('gives every catalogue part with a mount on this car a sprite, or no sprite at all', () => {
    /*
     * Bodywork is shut on this car, so most catalogue parts have no artwork here and
     * must not be fittable. The check is that the two agree: a part with a sprite is a
     * part the car will accept.
     */
    for (const part of PART_CATALOGUE) {
      if (part.sprite === null) continue;
      const path = `sprites/components/${part.slot}/${part.sprite.variant}.png`;
      if (!sprites.has(path)) continue;
      expect(model.sprite.attachmentPoints[part.slot]).toBeDefined();
    }
  });

  it('is deterministic', () => {
    const again = forgeSedanSprites();
    for (const [path, canvas] of sprites) {
      expect(Array.from((again.get(path) as PixelCanvas).toRgba())).toEqual(
        Array.from(canvas.toRgba()),
      );
    }
  });

  it('draws a substantial car rather than a few stray pixels', () => {
    const filled = forgeSedanBodyDrawing().opaqueCount();
    expect(filled).toBeGreaterThan(15000);
    expect(filled).toBeLessThan(25000);
  });
});

describe('avatar shadow', () => {
  it('is the one avatar file, on its own sheet', () => {
    expect([...forgeAvatarSet().keys()]).toEqual(['shadow/ground.png']);
    const shadow = forgeAvatarShadow();
    expect(shadow.width).toBe(AVATAR_SHADOW_CONTRACT.width);
    expect(shadow.height).toBe(AVATAR_SHADOW_CONTRACT.height);
  });

  it('is a footprint centred on the feet, straddling the contact line', () => {
    const shadow = forgeAvatarShadow();
    const bounds = shadow.contentBounds() as { x: number; width: number; y: number; height: number };
    // Wider than a stance, narrower than the sheet.
    expect(bounds.width).toBeGreaterThan(0.5 * PIXELS_PER_METER);
    expect(bounds.width).toBeLessThan(shadow.width);
    // Symmetric about the origin, so mirroring it for a left-facing avatar moves nothing.
    expect(bounds.x + bounds.width / 2).toBe(AVATAR_SHADOW_CONTRACT.originX);
    // Mostly behind the feet (above the contact line), a little in front of them.
    expect(bounds.y).toBeLessThan(AVATAR_SHADOW_CONTRACT.originY);
    expect(bounds.y + bounds.height - 1).toBeGreaterThanOrEqual(AVATAR_SHADOW_CONTRACT.originY);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(shadow.height);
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
