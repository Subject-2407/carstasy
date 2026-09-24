/**
 * Avatar artwork, drawn in the client from an appearance.
 *
 * There are no avatar files. A look is a small set of choices (`AvatarAppearance`), and
 * `@carstasy/avatar-rig` turns a look and a frame into pixels — so every combination of
 * every garment, face and height exists without a file for any of them, and a new
 * catalogue entry is wearable the moment it is in the data. This is where those pixels
 * become Phaser textures.
 *
 * ## Budgeted, and in order
 *
 * A frame is about 20 ms to draw, and a look is thirty of them. Drawing them all on the
 * frame the look appears would stall the game for half a second, so frames are queued and
 * drawn a few at a time within a per-frame budget (`pump`). The queue is ordered by what
 * is needed first — standing idle, then the walk, then everything else — and until a frame
 * is ready the view asks for the nearest one that is, so a new look appears at once and
 * fills in over a few frames rather than blinking in late.
 *
 * ## Palette ids to colours, once
 *
 * The rig paints palette *ids*; resolving each through the palette per pixel is the
 * expensive half of making a texture, so resolved colours are cached for the page.
 */

import Phaser from 'phaser';
import { ENTER_FRAMES, IDLE_FRAMES, INTERACT_FRAMES, RUN_FRAMES, SEAT_HIP_M, STANDING_FRAMES, TURN_FRAMES, WALK_FRAMES, drawFigure, poseForFrame, seatedPoseFor } from '@carstasy/avatar-rig';
import type { AvatarFrame, AvatarLook, RigImage } from '@carstasy/avatar-rig';
import { AVATAR_SPRITE_CONTRACT, PIXELS_PER_METER, getPaletteColour } from '@carstasy/game-data';
import type { VehicleModel } from '@carstasy/shared-types';

/** Order standing frames are drawn in: what a new avatar needs on screen first, first. */
const DRAW_ORDER: readonly AvatarFrame[] = Object.freeze([
  IDLE_FRAMES[0],
  ...WALK_FRAMES,
  ...IDLE_FRAMES.slice(1),
  ...RUN_FRAMES,
  ...TURN_FRAMES,
  ...ENTER_FRAMES,
  ...INTERACT_FRAMES,
]);

const STANDING_CONTRACT = Object.freeze({
  canvasWidth: AVATAR_SPRITE_CONTRACT.canvasWidth,
  canvasHeight: AVATAR_SPRITE_CONTRACT.canvasHeight,
  originX: AVATAR_SPRITE_CONTRACT.originX,
  originY: AVATAR_SPRITE_CONTRACT.originY,
});

/** A stable id for a look: the same choices always produce the same id. */
export function lookId(look: AvatarLook): string {
  const text = JSON.stringify(look, Object.keys(flatten(look)).sort());
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** Every key in a nested object, so the stringify above orders the whole tree. */
function flatten(value: unknown, into: Record<string, true> = {}): Record<string, true> {
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      into[key] = true;
      flatten(child, into);
    }
  }
  return into;
}

const rgba = new Map<string, number>();
/** A palette id as packed little-endian RGBA, cached. */
function packed(id: string): number {
  let value = rgba.get(id);
  if (value === undefined) {
    const c = getPaletteColour(id);
    value = (255 << 24) | (c.b << 16) | (c.g << 8) | c.r;
    rgba.set(id, value);
  }
  return value;
}

interface Job {
  key: string;
  draw: () => RigImage;
  /** Pixels outside this mask are left clear: an occupant is only ever seen through the glass. */
  mask: Uint8Array | null;
}

export class AvatarArt {
  private readonly queue: Job[] = [];
  private readonly queued = new Set<string>();
  /** Keys created by this cache, per look, so a look that is no longer worn can be dropped. */
  private readonly byLook = new Map<string, Set<string>>();

  constructor(private readonly scene: Phaser.Scene) {}

  /** Queue every standing frame of a look, in the order they are needed. */
  prefetch(look: AvatarLook): void {
    for (const frame of DRAW_ORDER) this.enqueueStanding(look, frame, false);
  }

  /**
   * The texture for a standing frame, or the nearest ready stand-in while it is drawn.
   * `null` only before anything at all is ready for this look.
   */
  standing(look: AvatarLook, frame: AvatarFrame): string | null {
    const key = this.standingKey(look, frame);
    if (this.scene.textures.exists(key)) return key;
    this.enqueueStanding(look, frame, true);
    const idle = this.standingKey(look, IDLE_FRAMES[0]);
    return this.scene.textures.exists(idle) ? idle : null;
  }

  /**
   * The texture of a look sitting in one of a vehicle's seats, on that vehicle's canvas,
   * or `null` while it is being drawn or when the vehicle shows no such seat.
   */
  occupant(look: AvatarLook, model: VehicleModel, role: 'driver' | 'passenger', glass: Uint8Array | null): string | null {
    const seat = model.sprite.seatPoints?.[role];
    if (seat === undefined) return null;
    const key = `avatar_${lookId(look)}_${model.id}_${role}`;
    if (this.scene.textures.exists(key)) return key;
    if (!this.queued.has(key)) {
      const { canvasWidth, canvasHeight } = model.sprite;
      this.push(
        look,
        {
          key,
          mask: glass,
          draw: () =>
            drawFigure(look, seatedPoseFor(role, look.heightM), {
              canvasWidth,
              canvasHeight,
              originX: seat.x,
              originY: Math.round(seat.y + SEAT_HIP_M * PIXELS_PER_METER),
            }),
        },
        true,
      );
    }
    return null;
  }

  /** Draw queued frames until the budget is spent. At least one, so the queue always drains. */
  pump(budgetMs: number): void {
    const start = performance.now();
    while (this.queue.length > 0) {
      const job = this.queue.shift() as Job;
      this.queued.delete(job.key);
      if (!this.scene.textures.exists(job.key)) this.bake(job);
      if (performance.now() - start >= budgetMs) break;
    }
  }

  /** Whether anything is still waiting to be drawn. */
  get busy(): boolean {
    return this.queue.length > 0;
  }

  /** Drop every texture of every look except these. */
  keepOnly(looks: readonly AvatarLook[]): void {
    const keep = new Set(looks.map(lookId));
    for (const [id, keys] of this.byLook) {
      if (keep.has(id)) continue;
      for (const key of keys) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
      this.byLook.delete(id);
    }
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const job = this.queue[i] as Job;
      if (![...keep].some((id) => job.key.startsWith(`avatar_${id}_`))) {
        this.queued.delete(job.key);
        this.queue.splice(i, 1);
      }
    }
  }

  private standingKey(look: AvatarLook, frame: AvatarFrame): string {
    return `avatar_${lookId(look)}_${frame}`;
  }

  private enqueueStanding(look: AvatarLook, frame: AvatarFrame, urgent: boolean): void {
    if (!STANDING_FRAMES.includes(frame)) return;
    const key = this.standingKey(look, frame);
    if (this.scene.textures.exists(key) || this.queued.has(key)) {
      if (urgent) this.promote(key);
      return;
    }
    this.push(look, { key, mask: null, draw: () => drawFigure(look, poseForFrame(frame), STANDING_CONTRACT) }, urgent);
  }

  private push(look: AvatarLook, job: Job, urgent: boolean): void {
    this.queued.add(job.key);
    if (urgent) this.queue.unshift(job);
    else this.queue.push(job);
    const id = lookId(look);
    let keys = this.byLook.get(id);
    if (keys === undefined) {
      keys = new Set();
      this.byLook.set(id, keys);
    }
    keys.add(job.key);
  }

  private promote(key: string): void {
    const index = this.queue.findIndex((job) => job.key === key);
    if (index > 0) this.queue.unshift(...this.queue.splice(index, 1));
  }

  private bake(job: Job): void {
    const image = job.draw();
    const texture = this.scene.textures.createCanvas(job.key, image.width, image.height);
    if (texture === null) return;
    const context = texture.getContext();
    const data = context.createImageData(image.width, image.height);
    const words = new Uint32Array(data.data.buffer);
    const { pixels } = image;
    for (let i = 0; i < pixels.length; i++) {
      const id = pixels[i];
      if (id === null || id === undefined) continue;
      if (job.mask !== null && job.mask[i] === 0) continue;
      words[i] = packed(id);
    }
    context.putImageData(data, 0, 0);
    texture.refresh();
  }
}

/**
 * Where a texture is opaque, as a mask — the glass an occupant is seen through.
 *
 * Read once per window artwork and cached: it is a canvas read of a 512 x 256 image, cheap
 * once and wasteful every frame.
 */
const masks = new Map<string, Uint8Array | null>();
export function opaqueMask(scene: Phaser.Scene, key: string): Uint8Array | null {
  if (masks.has(key)) return masks.get(key) ?? null;
  if (!scene.textures.exists(key)) return null;
  const source = scene.textures.get(key).getSourceImage() as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return null;
  context.drawImage(source, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const mask = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < mask.length; i++) mask[i] = (data[i * 4 + 3] as number) > 0 ? 1 : 0;
  masks.set(key, mask);
  return mask;
}
