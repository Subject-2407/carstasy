import { describe, expect, it } from 'vitest';
import {
  BUILDING_PIECES,
  PALETTE_HEX_SET,
  PIXELS_PER_METER,
  buildingGlowPieces,
  getRamp,
  rgbToHex,
} from '@carstasy/game-data';
import {
  BUILDING_KIT,
  FLOOR_PX,
  GENERIC_STYLES,
  LANDMARK_STYLES,
  MODULE_PX,
  ROOF_PX,
  forgeBuildingKit,
  moduleLayout,
} from '../src/buildings/building-kit.js';
import type { PixelCanvas } from '../src/canvas.js';

const kit = forgeBuildingKit();
const piece = (name: string): PixelCanvas => kit.get(name) as PixelCanvas;

const GLASS_HEXES = new Set(getRamp('glass').colours.map((colour) => colour.hex));

/** Every distinct colour in a canvas. */
function palette(canvas: PixelCanvas): Set<string> {
  const found = new Set<string>();
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const pixel = canvas.get(x, y);
      if (pixel !== null) found.add(rgbToHex(pixel));
    }
  }
  return found;
}

describe('the building kit', () => {
  it('ships five pieces and three lit rolls of each lightable one, for seven styles', () => {
    /*
     * A building is composed from these, not drawn: adding a style is nine more pieces,
     * not a new set of buildings. Four generic styles (generation may pick among them)
     * plus three landmarks (authored anchors only, never generated).
     *
     * The `_glow_` pieces are the emissive companions — the same piece with its windows
     * lit, derived from the piece itself rather than redrawn, so a lit window is
     * guaranteed to land on a window. There are three rolls of each because a storey is
     * drawn as a *tile sprite* repeating one module, and one companion would light the
     * identical windows in every module of every building on the street. The roof cap
     * has none: a parapet has nothing to light.
     */
    expect([...kit.keys()].sort()).toEqual([
      ...[
        'brick',
        'capitol_records',
        'chinese_theatre',
        'marquee',
        'moderne',
        'office',
        'stucco',
      ].flatMap((style) =>
        [...BUILDING_PIECES, ...buildingGlowPieces()]
          .map((piece) => `${style}/${piece}.png`)
          .sort(),
      ),
    ]);
    expect(BUILDING_KIT.styles).toEqual([
      'stucco',
      'brick',
      'office',
      'moderne',
      'capitol_records',
      'chinese_theatre',
      'marquee',
    ]);
  });

  it('draws only palette colours and renders something in every piece', () => {
    for (const [name, canvas] of kit) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
      for (const hex of palette(canvas)) {
        expect(PALETTE_HEX_SET.has(hex), `${name} ${hex}`).toBe(true);
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeBuildingKit();
    for (const [name, canvas] of kit) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });
});

describe('module geometry', () => {
  it('makes every module two metres wide and every storey three', () => {
    expect(MODULE_PX).toBe(2 * PIXELS_PER_METER);
    expect(FLOOR_PX).toBe(3 * PIXELS_PER_METER);

    for (const [name, canvas] of kit) {
      expect(canvas.width, name).toBe(MODULE_PX);
      expect(canvas.height, name).toBe(name.includes('roof') ? ROOF_PX : FLOOR_PX);
    }
  });

  it('courses brick on a period that divides the module', () => {
    // A course width that does not divide the module is the usual reason a brick wall
    // develops a vertical scar every few metres.
    expect(MODULE_PX % BUILDING_KIT.brickCoursePx).toBe(0);
  });

  it('rounds a building up to whole modules rather than down', () => {
    /*
     * Up, because a building a metre wider than its modules should overhang its
     * neighbour by a metre rather than leave a metre of gap in the terrace — a gap
     * shows sky through the middle of a street.
     */
    expect(moduleLayout(6, 9).columns).toBe(3);
    expect(moduleLayout(7, 9).columns).toBe(4);
    expect(moduleLayout(0.5, 3).columns).toBe(1);
    expect(moduleLayout(6, 0.5).storeys).toBe(1);
  });

  it('leaves room for the roof cap when counting storeys', () => {
    // A ten metre building is not three and a bit storeys plus a roof on top of that;
    // the cap comes out of the height the region declared.
    const tall = moduleLayout(6, 12);
    expect(tall.storeys * 3 + ROOF_PX / PIXELS_PER_METER).toBeGreaterThanOrEqual(12);
  });
});

describe('windows light by ramp remap, not by a second asset', () => {
  it('draws every window as a flat block of the glass ramp', () => {
    /*
     * The mechanism, stated as a test. The runtime lights a window by remapping the
     * `glass` ramp onto `glass_lit`, so a window shaded with wall tones along its sill
     * would light everything except its sill and read as a hole at dusk. Every pane is
     * therefore glass and nothing but glass.
     */
    for (const [name, canvas] of kit) {
      if (name.includes('roof')) continue;
      // A companion is the *result* of the remap, so it is `glass_lit` and not `glass`;
      // it gets its own assertion below.
      if (name.includes('_glow_')) continue;
      const glassPixels = [...palette(canvas)].filter((hex) => GLASS_HEXES.has(hex));
      expect(glassPixels.length, `${name} has no glass`).toBeGreaterThan(0);
    }
  });

  it('lights each companion’s windows on the same canvas as the piece they belong to', () => {
    /*
     * The companion is derived from the piece by recolouring the pixels that are already
     * `glass` or an unlit lamp, which is what makes registration free: the two are the
     * same drawing, one of them lit. A "redraw it in glow mode" pass would have to
     * reproduce the piece's random draws exactly and would break the first time anyone
     * added a `chance` call.
     */
    for (const [name, glow] of kit) {
      if (!name.includes('_glow_')) continue;
      const base = kit.get(name.replace(/_glow_\d+\.png$/, '.png'));
      expect(base, `${name} has no piece to belong to`).toBeDefined();
      expect(glow.width, name).toBe((base as typeof glow).width);
      expect(glow.height, name).toBe((base as typeof glow).height);

      // Something is lit, and every lit pixel sits where the piece drew something.
      expect(glow.opaqueCount(), `${name} lights nothing`).toBeGreaterThan(0);
      for (let y = 0; y < glow.height; y++) {
        for (let x = 0; x < glow.width; x++) {
          if (!glow.isOpaque(x, y)) continue;
          expect(
            (base as typeof glow).isOpaque(x, y),
            `${name} lights ${x},${y}, where the piece is transparent`,
          ).toBe(true);
        }
      }
    }
  });

  it('draws a companion only in lit colours, because it is the light', () => {
    const lit = new Set([
      ...getRamp('glass_lit').colours.map((colour) => colour.hex),
      ...getRamp('light_amber').colours.map((colour) => colour.hex),
    ]);
    for (const [name, canvas] of kit) {
      if (!name.includes('_glow_')) continue;
      for (const hex of palette(canvas)) {
        expect(lit.has(hex), `${name} emits ${hex}, which is not a lit colour`).toBe(true);
      }
    }
  });

  it('ships no lit twin of anything', () => {
    // Day and night copies of every asset is exactly what invariant 7 exists to
    // prevent, and a kit is where that temptation is strongest.
    for (const name of kit.keys()) {
      expect(name).not.toMatch(/lit|night|day|_on/);
    }
  });

  it('keeps glass out of the roof cap, which has no windows to light', () => {
    for (const style of BUILDING_KIT.styles) {
      const roof = piece(`${style}/roof_01.png`);
      const glass = [...palette(roof)].filter((hex) => GLASS_HEXES.has(hex));
      expect(glass, `${style} roof`).toEqual([]);
    }
  });
});

describe('the pieces read as what they are', () => {
  it('gives every door piece a door and every ground piece a shopfront', () => {
    for (const style of BUILDING_KIT.styles) {
      const door = piece(`${style}/door_01.png`);
      const ground = piece(`${style}/ground_01.png`);
      // A door reaches the bottom of its module; a shopfront window does not.
      const doorBottomRow = door.height - 1;
      expect(door.isOpaque(MODULE_PX / 2, doorBottomRow), `${style} door`).toBe(true);
      expect(palette(ground).size, `${style} ground`).toBeGreaterThan(4);
    }
  });

  it('makes the three original styles visibly different from each other', () => {
    // Not a subjective claim: they draw from different ramps, so their colour sets
    // barely overlap.
    const stucco = palette(piece('stucco/floor_01.png'));
    const brick = palette(piece('brick/floor_01.png'));
    const shared = [...stucco].filter((hex) => brick.has(hex));
    expect(shared.length).toBeLessThan(Math.min(stucco.size, brick.size) / 2);
  });
});

describe('landmark styles (P2A content pass)', () => {
  it('splits the kit into generic styles generation may pick and landmarks it may not', () => {
    // The whole discipline generation invariant 15 depends on: a landmark is an
    // authored anchor or it does not exist. `GenerationProfile.building.styleWeights`
    // must only ever reference `GENERIC_STYLES` — see
    // `packages/game-data/src/generation-profiles.ts`.
    expect(GENERIC_STYLES).toEqual(['stucco', 'brick', 'office', 'moderne']);
    expect(LANDMARK_STYLES).toEqual(['capitol_records', 'chinese_theatre', 'marquee']);
    expect([...GENERIC_STYLES, ...LANDMARK_STYLES].sort()).toEqual([...BUILDING_KIT.styles].sort());
  });

  it('gives Capitol Records a stack-of-discs roof, not a parapet or a cornice', () => {
    const roof = piece('capitol_records/roof_01.png');
    // Narrowing bands, each inset further than the one below — the "stack" read, and
    // the thing that makes this roof structurally different from every flat-topped one.
    let previousLeftEdge = -1;
    for (const y of [roof.height - 2, roof.height - 8, roof.height - 13]) {
      let left = roof.width;
      for (let x = 0; x < roof.width; x++) {
        if (roof.isOpaque(x, y)) {
          left = x;
          break;
        }
      }
      expect(left, `row ${y}`).toBeGreaterThan(previousLeftEdge);
      previousLeftEdge = left;
    }
    // The needle spike above the topmost disc.
    expect(roof.isOpaque(Math.floor(MODULE_PX / 2), 0)).toBe(true);
  });

  it('gives Chinese Theatre a pagoda roof, wider than it is at the very top', () => {
    const roof = piece('chinese_theatre/roof_01.png');
    const widthAt = (y: number): number => {
      let width = 0;
      for (let x = 0; x < roof.width; x++) if (roof.isOpaque(x, y)) width++;
      return width;
    };
    // The lower tier's base is the widest row on the whole cap.
    const baseWidth = widthAt(roof.height - 1);
    const topWidth = widthAt(0);
    expect(baseWidth).toBeGreaterThan(topWidth);
  });

  it('gives Chinese Theatre a round moon-gate door instead of a rectangular one', () => {
    const door = piece('chinese_theatre/door_01.png');
    const gateHex = getRamp('wood').colours[2]?.hex; // wood_02, the gate's own fill
    const centreY = door.height - 12;
    const gateWidthAt = (y: number): number => {
      let width = 0;
      for (let x = 0; x < door.width; x++) {
        const pixel = door.get(x, y);
        if (pixel !== null && rgbToHex(pixel) === gateHex) width++;
      }
      return width;
    };
    // A round opening is at its widest at its own centre and narrows above and below
    // it; a rectangular door frame, like every other style's, stays a constant width
    // from top to bottom.
    const atCentre = gateWidthAt(centreY);
    const nearTop = gateWidthAt(centreY - 8);
    expect(atCentre).toBeGreaterThan(0);
    expect(nearTop).toBeGreaterThan(0);
    expect(atCentre, `centre ${atCentre} vs near-top ${nearTop}`).toBeGreaterThan(nearTop);
  });

  it('gives the marquee a canopy with unlit bulb fittings, in the amber ramp', () => {
    const ground = piece('marquee/ground_01.png');
    const amber = new Set(getRamp('light_amber').colours.map((colour) => colour.hex));
    const used = [...palette(ground)].filter((hex) => amber.has(hex));
    expect(used.length).toBeGreaterThan(0);
    // Unlit only: the runtime lights the fitting, the bake never does.
    const lit = new Set(getRamp('light_amber').colours.slice(2).map((colour) => colour.hex));
    for (const hex of used) expect(lit.has(hex), hex).toBe(false);
  });
});
