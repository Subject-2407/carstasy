#!/usr/bin/env tsx
/**
 * Compose one 640x360 frame of an area's background and write it as a PNG.
 *
 * A reviewing instrument, not part of the build. The distance layers are the hardest
 * thing in the asset pipeline to judge from the individual panels — a tier reads
 * completely differently once the tier in front of it is occluding its foot and the sky
 * gradient is behind it — and the only other way to see the composite is to boot the
 * client, which cannot be done in CI or in a terminal.
 *
 * It deliberately reuses the *same* inputs the client uses: the forged panels off the
 * generators next door, and `skyGradientTile` from `@carstasy/game-data`, which is
 * literally the function `apps/client/src/rendering/sky-gradient.ts` turns into a
 * texture. A preview drawn from its own copy of any of that would be a preview of
 * something else.
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-frame.ts out.png [cameraM]
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimeState } from '@carstasy/shared-types';
import type { LightingProfileEntry } from '@carstasy/shared-types';
import { decodePng } from '@carstasy/asset-validator';
import {
  AUTHORED_ART_SCALE,
  BUILDING_FLOOR_PX,
  NATIVE_HEIGHT,
  NATIVE_WIDTH,
  PIXELS_PER_METER,
  SKY_DITHER_PX,
  ambientTintFor,
  cloudTintFor,
  depthShadeFor,
  findPaletteColourByHex,
  getPaletteColour,
  nearestPaletteColour,
  rgbToHex,
  skyGradientTile,
  skyStopsFor,
} from '@carstasy/game-data';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';
import { forgeHollywoodParallax } from './environment/hollywood-parallax.js';
import { forgeHollywoodProps } from './environment/hollywood-props.js';
import { forgeBuildingKit } from './buildings/building-kit.js';

/**
 * The facade row Hollywood's own panels are bottomed out on.
 *
 * Mirrors `FACADE_SCREEN_Y` in the area source. Duplicated here rather than imported
 * because `tools/region-builder` is not a dependency of the forge and must not become
 * one — a preview script is not worth a new edge in the dependency graph.
 *
 * 496 since the render scale doubled: `round(NATIVE_HEIGHT * 0.6)` plus the facade's own
 * world y in pixels. A mirrored number is a number that can go stale, and this one did —
 * the preview drew the whole street in the top tenth of the frame for one afternoon.
 */
const here = dirname(fileURLToPath(import.meta.url));

const FACADE_SCREEN_Y = 496;

/**
 * The row the sky gradient's brightest step lands on — the area's visual horizon, which
 * is the hills' crest line and not the ground. Mirrors the `gradientHorizonPx` the area
 * declares on its sky layer.
 */
const SKY_HORIZON_Y = 250;

interface PreviewLayer {
  panel: string;
  factor: number;
  yOffsetPx: number;
  driftPx?: number;
  /** Emissive companion, blitted over the panel when the lights are on. */
  glow?: string;
}

/** Hollywood's background layers, in draw order, matching its area definition. */
const LAYERS: readonly PreviewLayer[] = [
  { panel: 'hollywood/cloud_01.png', factor: 0.04, yOffsetPx: 4, driftPx: -40 },
  {
    panel: 'hollywood/skyline_far_01.png',
    factor: 0.1,
    yOffsetPx: FACADE_SCREEN_Y - 128 * AUTHORED_ART_SCALE,
    // The sign's steady core only — the halo now breathes on its own layer, which this
    // single-glow preview schema has no slot for.
    glow: 'hollywood/skyline_far_core_01.png',
  },
  {
    panel: 'hollywood/skyline_canyon_01.png',
    factor: 0.18,
    yOffsetPx: FACADE_SCREEN_Y - 96 * AUTHORED_ART_SCALE,
    glow: 'hollywood/skyline_canyon_glow_01.png',
  },
  {
    panel: 'hollywood/skyline_mid_01.png',
    factor: 0.3,
    yOffsetPx: FACADE_SCREEN_Y - 88 * AUTHORED_ART_SCALE,
    glow: 'hollywood/skyline_mid_glow_01.png',
  },
];

/** Paint the runtime sky gradient across the frame, for a region time state. */
function drawSky(frame: PixelCanvas, state: TimeState): void {
  const tile = skyGradientTile({
    stops: skyStopsFor(state),
    heightPx: NATIVE_HEIGHT,
    horizonPx: SKY_HORIZON_Y,
  });
  for (let y = 0; y < NATIVE_HEIGHT; y++) {
    const row = tile[y] as readonly string[];
    for (let x = 0; x < NATIVE_WIDTH; x++) {
      frame.plot(x, y, row[x % SKY_DITHER_PX] as string);
    }
  }
}

/**
 * Blit a tiled panel at its parallax offset, skipping its transparent pixels.
 *
 * `tint` multiplies, exactly as Phaser's `setTint` does at runtime, and the result is
 * snapped back onto the palette by nearest colour. That last step is what the real
 * renderer does *not* do — a GPU tint lands wherever it lands — so the preview is
 * slightly more quantised than the game. It is worth it: the alternative is a preview
 * that can show off-palette colours, and then the palette assertion in the tests and
 * the thing on screen disagree.
 */
function drawPanel(
  frame: PixelCanvas,
  panel: PixelCanvas,
  layer: PreviewLayer,
  cameraPx: number,
  tint?: { r: number; g: number; b: number },
): void {
  const offset = Math.round(-cameraPx * layer.factor) + (layer.driftPx ?? 0);
  for (let y = 0; y < panel.height; y++) {
    const row = layer.yOffsetPx + y;
    if (row < 0 || row >= NATIVE_HEIGHT) continue;
    for (let x = 0; x < NATIVE_WIDTH; x++) {
      const source = (((x - offset) % panel.width) + panel.width) % panel.width;
      const pixel = panel.get(source, y);
      if (pixel === null) continue;
      const shaded =
        tint === undefined
          ? pixel
          : {
              r: Math.round((pixel.r * tint.r) / 255),
              g: Math.round((pixel.g * tint.g) / 255),
              b: Math.round((pixel.b * tint.b) / 255),
            };
      frame.set(x, row, nearestPaletteColour(shaded));
    }
  }
}

/** Stamp a prop sprite with its origin at the ground contact centre. */
function drawProp(frame: PixelCanvas, sprite: PixelCanvas, x: number, groundRow: number): void {
  const left = x - Math.floor(sprite.width / 2);
  const top = groundRow - sprite.height;
  for (let sy = 0; sy < sprite.height; sy++) {
    for (let sx = 0; sx < sprite.width; sx++) {
      const pixel = sprite.get(sx, sy);
      if (pixel === null) continue;
      const colour = findPaletteColourByHex(rgbToHex(pixel));
      if (colour !== undefined) frame.set(left + sx, top + sy, colour);
    }
  }
}

/**
 * Load a PNG off disk into a canvas.
 *
 * Only used by `--before`, to compose the *previous* version of this background out of
 * the panels as they were committed. Reconstructing it from memory or from a
 * description would make the comparison worthless, which is the whole reason a before
 * mode exists at all.
 */
async function loadPanel(path: string): Promise<PixelCanvas> {
  const decoded = decodePng(new Uint8Array(await readFile(path)));
  const canvas = new PixelCanvas(decoded.width, decoded.height);
  for (let y = 0; y < decoded.height; y++) {
    for (let x = 0; x < decoded.width; x++) {
      const offset = (y * decoded.width + x) * 4;
      if ((decoded.pixels[offset + 3] as number) === 0) continue;
      const colour = findPaletteColourByHex(
        rgbToHex({
          r: decoded.pixels[offset] as number,
          g: decoded.pixels[offset + 1] as number,
          b: decoded.pixels[offset + 2] as number,
        }),
      );
      if (colour !== undefined) canvas.set(x, y, colour);
    }
  }
  return canvas;
}

/** The layer stack as it was before the environment pass: two panels, no clouds. */
/** The region's own lighting profile for a time state, read from the baked package. */
async function loadRegionLighting(state: TimeState): Promise<LightingProfileEntry> {
  const path = resolve(here, '..', '..', '..', 'assets', 'regions', 'losangeles', 'region.json');
  const baked = JSON.parse(await readFile(path, 'utf8')) as {
    region: { lightingProfile: Record<string, LightingProfileEntry> };
  };
  const entry = baked.region.lightingProfile[state];
  if (entry === undefined) throw new Error(`preview: region has no lighting for "${state}"`);
  return entry;
}

const BEFORE_LAYERS: readonly PreviewLayer[] = [
  { panel: 'skyline_far_01.png', factor: 0.1, yOffsetPx: FACADE_SCREEN_Y - 160 * AUTHORED_ART_SCALE },
  { panel: 'skyline_mid_01.png', factor: 0.3, yOffsetPx: FACADE_SCREEN_Y - 96 },
];

async function main(): Promise<number> {
  const out = resolve(process.argv[2] ?? 'preview.png');
  const cameraM = Number(process.argv[3] ?? 30);
  /*
   * A region time state rather than a ramp name: the sky is a profile per state now,
   * because night is not a ramp — it is `ink` overhead, purple through the middle and
   * sodium orange along the horizon where the city lights its own sky.
   */
  const state = (process.argv[4] ?? 'sunset') as TimeState;
  /*
   * The lighting profile comes from the *baked region package*, which is the same file
   * the client fetches. A local copy of the eight entries would be a second
   * representation of region data living in a preview tool, and it would be wrong the
   * first time anybody retuned dusk.
   */
  const lighting = await loadRegionLighting(state);
  const ambient = ambientTintFor(lighting);
  /*
   * `--before <dir>` composes the previous background instead: the flat single-colour
   * sky (`sky_day_02`, which is what `world-scene.ts` painted the whole camera with)
   * and the two panels as they were, read from `<dir>`.
   */
  const beforeDir = process.argv[5] === '--before' ? process.argv[6] : undefined;
  const cameraPx = cameraM * PIXELS_PER_METER;

  const panels = forgeHollywoodParallax();
  const props = forgeHollywoodProps();

  const frame = new PixelCanvas(NATIVE_WIDTH, NATIVE_HEIGHT);

  if (beforeDir === undefined) {
    drawSky(frame, state);
    const clouds = getPaletteColour(cloudTintFor(state));
    for (const layer of LAYERS) {
      const panel = panels.get(layer.panel);
      if (panel === undefined) throw new Error(`preview: no panel "${layer.panel}"`);
      /*
       * The cloud bank carries its own per-hour colour and the rest of the background
       * takes the ambient — exactly the split the client makes, because the cloud tint
       * already encodes the hour and multiplying it by the ambient too would darken it
       * twice.
       */
      /*
       * Further layers take less of the ambient once it is dark, exactly as the client
       * does — the street has lamps on it and the hills behind it have nothing.
       */
      const shade = depthShadeFor(lighting, layer.factor);
      const shaded = {
        r: Math.round(ambient.r * shade),
        g: Math.round(ambient.g * shade),
        b: Math.round(ambient.b * shade),
      };
      drawPanel(frame, panel, layer, cameraPx, layer.panel.includes('cloud') ? clouds : shaded);
      // The emissive companion, when the region says the lights are on. Additive at
      // runtime; here it simply overwrites, which is close enough to judge by.
      const glow = layer.glow === undefined ? undefined : panels.get(layer.glow);
      if (glow !== undefined && lighting.artificialLightsOn) {
        drawPanel(frame, glow, layer, cameraPx);
      }
    }
  } else {
    frame.fillRect(0, 0, NATIVE_WIDTH, NATIVE_HEIGHT, 'sky_day_02');
    for (const layer of BEFORE_LAYERS) {
      drawPanel(frame, await loadPanel(resolve(beforeDir, layer.panel)), layer, cameraPx);
    }
  }

  /*
   * A stand-in street so the background is judged against something at world scale
   * rather than against nothing. Not the real `StreetView` — that needs Phaser — just
   * a pavement band, a carriageway and a row of the area's own furniture, at the rows
   * the client would put them on.
   */
  /*
   * A terrace of the building kit along the facade line, so the street's own frontages
   * are in the frame and not just the distance layers. Composed the way `StreetView`
   * composes them — a ground floor, alternating upper storeys, a roof cap — with the
   * same per-storey lit decision, so a night frame shows what the game shows.
   */
  const kit = forgeBuildingKit();
  const FLOOR_PX = BUILDING_FLOOR_PX;
  const facadeRow = FACADE_SCREEN_Y;
  const terrace: readonly [string, number, number, number][] = [
    ['stucco', 0, 128, 3],
    ['brick', 128, 96, 2],
    ['moderne', 224, 112, 4],
    ['office', 336, 112, 3],
    // A gap from 448 to the right edge, so the hills and the sign behind the street
    // stay in frame. A terrace across the whole width would hide the layers this tool
    // exists to judge.
  ];
  for (const [style, left, width, storeys] of terrace) {
    for (let storey = 0; storey < storeys; storey++) {
      const piece = storey === 0 ? 'ground_01' : `floor_0${(storey % 2) + 1}`;
      const top = facadeRow - FLOOR_PX * (storey + 1);

      const draw = (name: string, from: number, span: number, emit: boolean): void => {
        const tile = kit.get(`${style}/${name}.png`);
        if (tile === undefined) return;
        for (let y = 0; y < tile.height; y++) {
          for (let x = from; x < from + span; x++) {
            const pixel = tile.get(x % tile.width, y);
            if (pixel === null) continue;
            const shaded = emit
              ? pixel
              : {
                  r: Math.round((pixel.r * ambient.r) / 255),
                  g: Math.round((pixel.g * ambient.g) / 255),
                  b: Math.round((pixel.b * ambient.b) / 255),
                };
            frame.set(left + x, top + y, nearestPaletteColour(shaded));
          }
        }
      };

      draw(piece, 0, width, false);
      if (!lighting.artificialLightsOn) continue;

      /*
       * Spans with their own lit/unlit decision and their own roll, mirroring
       * `StreetView.litStorey`. A single glow across the whole storey is what made the
       * frontages read as a uniform grid.
       */
      const spans = Math.max(1, Math.min(4, Math.round(width / 32 / 6)));
      for (let span = 0; span < spans; span++) {
        const roll = (style.length * 31 + storey * 17 + span * 7) % 10;
        if (roll >= 6) continue;
        const from = Math.round((width * span) / spans);
        const to = Math.round((width * (span + 1)) / spans);
        draw(`${piece}_glow_0${(roll % 3) + 1}`, from, to - from, true);
      }
    }
  }

  /*
   * A stand-in street: pavement, kerb, asphalt and a centre line. The real one comes from
   * the area's own surfaces, which this script does not load — it is here so the *height*
   * of everything above it can be judged, and it is scaled with the rest of the art so
   * the judgement is made against a street of the right depth.
   */
  const k = AUTHORED_ART_SCALE;
  const groundRow = FACADE_SCREEN_Y + 4 * k;
  frame.fillRect(0, FACADE_SCREEN_Y, NATIVE_WIDTH, 6 * k, 'sand_02');
  frame.fillRect(0, FACADE_SCREEN_Y, NATIVE_WIDTH, k, 'sand_03');
  frame.fillRect(0, groundRow + 2 * k, NATIVE_WIDTH, 4 * k, 'concrete_02');
  frame.fillRect(0, groundRow + 6 * k, NATIVE_WIDTH, NATIVE_HEIGHT - groundRow - 6 * k, 'asphalt_02');
  for (let x = 0; x < NATIVE_WIDTH; x += 32 * k) {
    frame.fillRect(x, groundRow + 40 * k, 16 * k, 2 * k, 'white_01');
  }

  /*
   * The furniture. `--before` stands the *generic* streetlight here instead — the plain
   * cobra-head from the road set, which is what lined this street before Hollywood had
   * its own — and nothing else, because nothing else existed.
   */
  const furniture: readonly [string, number][] =
    beforeDir === undefined
      ? [
          ['hollywood/streetlight_01.png', 90],
          ['hollywood/palm_01.png', 250],
          ['hollywood/marquee_sign_01.png', 420],
          ['hollywood/bus_shelter_01.png', 560],
        ]
      : [];
  for (const [key, x] of furniture) {
    const sprite = props.get(key);
    if (sprite !== undefined) drawProp(frame, sprite, x, groundRow + 4);
  }

  /*
   * Ambient over the stand-in street, then the props' own emissive overlays on top.
   * Without the first, a night frame is judged against a noon-bright pavement; without
   * the second, the streetlights are the only thing in the picture that is not lit.
   */
  if (beforeDir === undefined) {
    for (let y = FACADE_SCREEN_Y; y < NATIVE_HEIGHT; y++) {
      for (let x = 0; x < NATIVE_WIDTH; x++) {
        const pixel = frame.get(x, y);
        if (pixel === null) continue;
        frame.set(
          x,
          y,
          nearestPaletteColour({
            r: Math.round((pixel.r * ambient.r) / 255),
            g: Math.round((pixel.g * ambient.g) / 255),
            b: Math.round((pixel.b * ambient.b) / 255),
          }),
        );
      }
    }

    if (lighting.artificialLightsOn) {
      for (const [key, x] of furniture) {
        const glow = props.get(key.replace(/_(\d+)\.png$/, '_glow_$1.png'));
        if (glow !== undefined) drawProp(frame, glow, x, groundRow + 4);
      }
    }
  }

  if (beforeDir !== undefined) {
    for (const [name, x] of [
      ['light/street_01.png', 90],
      ['losangeles/palm_01.png', 250],
      ['losangeles/pole_01.png', 420],
      ['light/street_01.png', 560],
    ] as const) {
      const root = name.startsWith('light/') ? 'roads' : 'environment';
      const sprite = await loadPanel(
        resolve(here, '..', '..', '..', 'assets', root, name),
      ).catch(() => null);
      if (sprite !== null) drawProp(frame, sprite, x, groundRow + 4);
    }
  }
  void getPaletteColour;

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, encodePng(frame.pixelWidth, frame.pixelHeight, frame.toRgba()));
  process.stdout.write(`preview: wrote ${out} (camera ${cameraM} m, ${state})\n`);
  return 0;
}

process.exitCode = await main();
