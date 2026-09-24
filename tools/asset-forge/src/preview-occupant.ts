#!/usr/bin/env tsx
/**
 * The Seiran with people in it, composed the way the client composes it, for review.
 *
 * Backdrop (with holes where the glass is), cabin, the seated occupants drawn by the rig
 * at the car's seat points, the bodywork over them, the wheels, and the glass on top at
 * its real opacity and film tint — over a striped street, so seeing *through* the car
 * shows as stripes in the windows. Unlike the other sheets this one blends, because the
 * glass does; it is a picture of the game, not an asset.
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-occupant.ts [out.png] [zoom]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEAT_HIP_M, drawFigure, seatedPoseFor } from '@carstasy/avatar-rig';
import type { AvatarLook } from '@carstasy/avatar-rig';
import { PIXELS_PER_METER, VEHICLE_SEDAN_001, getPaletteColour, getPart } from '@carstasy/game-data';
import type { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';
import { PREVIEW_LOOKS } from './preview-looks.js';
import { forgeSedanBackdrop, forgeSedanCabin, forgeSedanPanels, forgeSedanShadow, forgeSedanWheel } from './vehicles/sedan-001.js';

const sprite = VEHICLE_SEDAN_001.sprite;
const W = sprite.canvasWidth;
const H = sprite.canvasHeight;

type Rgb = [number, number, number];
const hex = (id: string): Rgb => {
  const c = getPaletteColour(id);
  return [c.r, c.g, c.b];
};

async function main(): Promise<number> {
  const [, , outArg, zoomArg] = process.argv;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out = outArg === undefined ? resolve(repoRoot, 'source/generated/preview_avatar_occupant.png') : resolve(outArg);
  const zoom = Math.max(1, Math.min(8, Number.parseInt(zoomArg ?? '3', 10) || 3));

  const scenes: [string, AvatarLook | null, AvatarLook | null][] = [
    ['empty', null, null],
    ['driver', PREVIEW_LOOKS[0] as AvatarLook, null],
    ['driver + passenger', PREVIEW_LOOKS[4] as AvatarLook, PREVIEW_LOOKS[1] as AvatarLook],
  ];
  const sceneW = 330;
  const x0 = 90;
  const frameH = 110;
  const y0 = 125;
  const px = new Uint8Array(sceneW * scenes.length * frameH * 4);
  const rowW = sceneW * scenes.length;
  const set = (x: number, y: number, c: Rgb): void => {
    if (x < 0 || y < 0 || x >= rowW || y >= frameH) return;
    const i = (y * rowW + x) * 4;
    px[i] = c[0];
    px[i + 1] = c[1];
    px[i + 2] = c[2];
    px[i + 3] = 255;
  };
  const get = (x: number, y: number): Rgb => {
    const i = (y * rowW + x) * 4;
    return [px[i] as number, px[i + 1] as number, px[i + 2] as number];
  };

  const glassPart = getPart('part_window_stock');
  const opacity = glassPart.sprite?.opacity ?? 1;
  const film = hex(glassPart.sprite?.tintPaletteId ?? 'white_02');

  scenes.forEach(([, driver, passenger], s) => {
    const ox = s * sceneW;
    // Street: sky, a striped facade behind, the road.
    for (let y = 0; y < frameH; y++) {
      for (let x = 0; x < sceneW; x++) {
        const road = y >= frameH - 11;
        const stripe = Math.floor((x + y) / 6) % 2 === 0;
        set(ox + x, y, road ? hex('asphalt_02') : y < 30 ? hex('sky_day_04') : stripe ? hex('stucco_03') : hex('stucco_02'));
      }
    }
    const stamp = (canvas: PixelCanvas | { width: number; height: number; get(x: number, y: number): { r: number; g: number; b: number } | null }, dx = 0, dy = 0, blend?: (under: Rgb, over: Rgb) => Rgb): void => {
      for (let y = y0; y < Math.min(H, y0 + frameH); y++) {
        for (let x = x0; x < Math.min(W, x0 + sceneW); x++) {
          const p = canvas.get(x - dx, y - dy);
          if (p === null) continue;
          const tx = ox + x - x0;
          const ty = y - y0;
          const over: Rgb = [p.r, p.g, p.b];
          set(tx, ty, blend === undefined ? over : blend(get(tx, ty), over));
        }
      }
    };
    const glassMask = forgeSedanPanels().get('window') as PixelCanvas;
    const occupant = (look: AvatarLook, role: 'driver' | 'passenger'): { width: number; height: number; get(x: number, y: number): { r: number; g: number; b: number } | null } => {
      const seat = sprite.seatPoints?.[role];
      if (seat === undefined) throw new Error(`no ${role} seat`);
      const image = drawFigure(look, seatedPoseFor(role, look.heightM), {
        canvasWidth: W,
        canvasHeight: H,
        originX: seat.x,
        originY: Math.round(seat.y + SEAT_HIP_M * PIXELS_PER_METER),
      });
      return {
        width: W,
        height: H,
        get: (x, y) => {
          if (x < 0 || y < 0 || x >= W || y >= H) return null;
          // Only ever seen through the glass, so only drawn there.
          if (!glassMask.isOpaque(x, y)) return null;
          const id = image.pixels[y * W + x];
          if (id === null || id === undefined) return null;
          const c = getPaletteColour(id);
          return { r: c.r, g: c.g, b: c.b };
        },
      };
    };

    const multiply = (under: Rgb, over: Rgb): Rgb => [(under[0] * over[0]) / 255, (under[1] * over[1]) / 255, (under[2] * over[2]) / 255];
    stamp(forgeSedanShadow(), sprite.origin.x - 160, sprite.origin.y - 15, (under) => multiply(under, [110, 110, 120]));
    stamp(forgeSedanBackdrop());
    stamp(forgeSedanCabin());
    if (passenger !== null) stamp(occupant(passenger, 'passenger'));
    if (driver !== null) stamp(occupant(driver, 'driver'));
    const panels = forgeSedanPanels();
    for (const [slot, panel] of panels) if (slot !== 'window') stamp(panel);
    const wheel = forgeSedanWheel();
    const half = Math.floor(wheel.width / 2);
    for (const c of sprite.wheelCentres) stamp(wheel, c.x - half, c.y - half);
    const window = panels.get('window') as PixelCanvas;
    stamp(window, 0, 0, (under, over) => {
      const tinted = multiply(over, film);
      return [0, 1, 2].map((i) => Math.round((under[i] as number) * (1 - opacity) + (tinted[i] as number) * opacity)) as Rgb;
    });
  });

  // Zoom.
  const zw = rowW * zoom;
  const zh = frameH * zoom;
  const zoomed = new Uint8Array(zw * zh * 4);
  for (let y = 0; y < zh; y++) {
    for (let x = 0; x < zw; x++) {
      const si = (Math.floor(y / zoom) * rowW + Math.floor(x / zoom)) * 4;
      const di = (y * zw + x) * 4;
      for (let k = 0; k < 4; k++) zoomed[di + k] = px[si + k] as number;
    }
  }
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, encodePng(zw, zh, zoomed));
  process.stdout.write(`${out} (${zw}x${zh}), glass opacity ${opacity}\n`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(1);
  },
);
