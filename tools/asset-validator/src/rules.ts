/**
 * The validation rules.
 *
 * Each rule is a pure function from an asset (plus shared context) to issues. They
 * enforce the contracts in CLAUDE.md §5 and SRS §39/§41/§42: naming, canvas and
 * origin, palette conformance, binary alpha, attachment-point alignment, and audio
 * channel/format discipline.
 */

import { PALETTE_HEX_SET, nearestPaletteColour, rgbToHex } from '@carstasy/game-data';
import { getVehicleSpriteContract } from '@carstasy/game-data';
import { ASSET_ID_PATTERN, PATH_SEGMENT_PATTERN, categoryForRoot } from './asset-id.js';
import { AudioParseError, parseAudio } from './formats/audio.js';
import { PngDecodeError, decodePng } from './formats/png.js';
import type { DecodedPng } from './formats/png.js';
import { matchesAnyGlob } from './glob.js';
import type { AssetFile, AssetRulesConfig, ValidationIssue } from './types.js';
import type { VehicleMetadata } from './vehicle-metadata.js';

export interface RuleContext {
  config: AssetRulesConfig;
  /** Vehicle metadata keyed by vehicle id, pre-scanned before the rules run. */
  vehicles: ReadonlyMap<string, VehicleMetadata>;
  /** Decoded image, when the asset is a sprite that decoded successfully. */
  image: DecodedPng | null;
}

type Rule = (asset: AssetFile, context: RuleContext) => ValidationIssue[];

const error = (
  asset: AssetFile,
  code: string,
  message: string,
  hint?: string,
): ValidationIssue => ({
  level: 'error',
  code,
  file: asset.relativePath,
  message,
  ...(hint === undefined ? {} : { hint }),
});

const warning = (
  asset: AssetFile,
  code: string,
  message: string,
  hint?: string,
): ValidationIssue => ({
  level: 'warning',
  code,
  file: asset.relativePath,
  message,
  ...(hint === undefined ? {} : { hint }),
});

// ---------------------------------------------------------------------------
// Naming (SRS §39)
// ---------------------------------------------------------------------------

const namingRule: Rule = (asset) => {
  const issues: ValidationIssue[] = [];
  const segments = asset.relativePath.split('/');

  if (categoryForRoot(segments[0] as string) === null) {
    issues.push(
      error(
        asset,
        'naming.unknown_category',
        `"${segments[0]}" is not a recognised asset category directory`,
        'Assets live under vehicles/, avatars/, environment/, buildings/, props/, roads/, UI/, VFX/, audio/, music/, regions/, events/, shared/ or fonts/.',
      ),
    );
    return issues;
  }

  // The root directory names are fixed by SRS §28 and include UI/ and VFX/; every
  // segment below it must be lowercase snake so ids derive identically on any OS.
  for (const segment of segments.slice(1)) {
    if (!PATH_SEGMENT_PATTERN.test(segment)) {
      issues.push(
        error(
          asset,
          'naming.bad_path_segment',
          `path segment "${segment}" is not lowercase snake_case`,
          'Use lowercase letters, digits and underscores. No spaces, no capitals, no ambiguity.',
        ),
      );
    }
  }

  if (!ASSET_ID_PATTERN.test(asset.id)) {
    issues.push(
      error(
        asset,
        'naming.bad_asset_id',
        `derived asset id "${asset.id}" is not a valid SRS §39 name`,
        'Expected <category>_<region>_<type>_<variant>_<state>, lowercase with single underscores.',
      ),
    );
  }

  return issues;
};

// ---------------------------------------------------------------------------
// Sprite format and pixel contracts (SRS §41.1)
// ---------------------------------------------------------------------------

const spriteFormatRule: Rule = (asset, context) => {
  if (asset.kind !== 'sprite') return [];
  if (context.image === null) return [];

  const issues: ValidationIssue[] = [];
  const { image } = context;

  if (image.width === 0 || image.height === 0) {
    issues.push(error(asset, 'sprite.empty_canvas', 'sprite has a zero dimension'));
  }

  let opaquePixels = 0;
  for (let i = 3; i < image.pixels.length; i += 4) {
    if ((image.pixels[i] as number) > 0) opaquePixels++;
  }
  if (opaquePixels === 0) {
    issues.push(
      error(
        asset,
        'sprite.fully_transparent',
        'sprite contains no visible pixels',
        'A placeholder that renders as nothing hides a generation bug until it reaches the game.',
      ),
    );
  }

  return issues;
};

const alphaRule: Rule = (asset, context) => {
  if (asset.kind !== 'sprite' || context.image === null) return [];
  if (matchesAnyGlob(asset.relativePath, context.config.allowSoftAlpha)) return [];

  const { pixels, width } = context.image;
  let softPixels = 0;
  let firstX = 0;
  let firstY = 0;
  let firstAlpha = 0;

  for (let i = 3; i < pixels.length; i += 4) {
    const alpha = pixels[i] as number;
    if (alpha !== 0 && alpha !== 255) {
      if (softPixels === 0) {
        const pixelIndex = (i - 3) / 4;
        firstX = pixelIndex % width;
        firstY = Math.floor(pixelIndex / width);
        firstAlpha = alpha;
      }
      softPixels++;
    }
  }

  if (softPixels > 0) {
    return [
      error(
        asset,
        'sprite.soft_alpha',
        `${softPixels} pixel(s) use partial alpha, first at (${firstX}, ${firstY}) with alpha ${firstAlpha}`,
        'Pixel art uses binary alpha: anti-aliased edges break nearest-neighbour scaling. Add the path to allowSoftAlpha in assets/asset-rules.json if this asset genuinely needs a soft edge.',
      ),
    ];
  }
  return [];
};

const paletteRule: Rule = (asset, context) => {
  if (asset.kind !== 'sprite' || context.image === null) return [];
  if (matchesAnyGlob(asset.relativePath, context.config.allowOffPalette)) return [];

  const { pixels, width } = context.image;
  // Report each distinct off-palette colour once: a wrong shade fills thousands of
  // pixels, and one line per colour is what an artist can act on.
  const offenders = new Map<string, { count: number; x: number; y: number }>();

  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] as number) === 0) continue;

    const hex = rgbToHex({
      r: pixels[i] as number,
      g: pixels[i + 1] as number,
      b: pixels[i + 2] as number,
    });
    if (PALETTE_HEX_SET.has(hex)) continue;

    const existing = offenders.get(hex);
    if (existing === undefined) {
      const pixelIndex = i / 4;
      offenders.set(hex, { count: 1, x: pixelIndex % width, y: Math.floor(pixelIndex / width) });
    } else {
      existing.count++;
    }
  }

  return [...offenders.entries()].map(([hex, info]) => {
    const nearest = nearestPaletteColour({
      r: Number.parseInt(hex.slice(1, 3), 16),
      g: Number.parseInt(hex.slice(3, 5), 16),
      b: Number.parseInt(hex.slice(5, 7), 16),
    });
    return error(
      asset,
      'palette.off_palette_colour',
      `${hex} is not on the master palette (${info.count} pixel(s), first at ${info.x}, ${info.y})`,
      `Nearest palette colour is ${nearest.id} (${nearest.hex}). Lighting and weather variation is a runtime operation, not a new palette entry.`,
    );
  });
};

// ---------------------------------------------------------------------------
// Vehicle canvas and origin contract (CLAUDE.md §3)
// ---------------------------------------------------------------------------

const vehicleCanvasRule: Rule = (asset, context) => {
  if (asset.kind !== 'sprite' || asset.category !== 'vehicle' || context.image === null) return [];

  const { ownerId } = asset;
  if (ownerId === null) {
    return [
      error(
        asset,
        'vehicle.no_owner_directory',
        'vehicle sprite is not inside a vehicle directory',
        'Expected assets/vehicles/<vehicle_id>/sprites/...',
      ),
    ];
  }

  const metadata = context.vehicles.get(ownerId);
  if (metadata === undefined) {
    return [
      error(
        asset,
        'vehicle.missing_metadata',
        `no metadata found for "${ownerId}"`,
        `Expected assets/vehicles/${ownerId}/metadata/vehicle.json declaring the canvas, origin and attachment points.`,
      ),
    ];
  }

  const contract = getVehicleSpriteContract(metadata.sprite.sizeClass);
  const { image } = context;

  if (image.width !== contract.canvasWidth || image.height !== contract.canvasHeight) {
    return [
      error(
        asset,
        'vehicle.canvas_mismatch',
        `canvas is ${image.width}x${image.height}, but size class "${metadata.sprite.sizeClass}" requires ${contract.canvasWidth}x${contract.canvasHeight}`,
        'Every vehicle and every modular part for it shares one canvas, so parts compose without seams. Pad with transparency rather than cropping.',
      ),
    ];
  }

  return [];
};

/**
 * Wheel centres declared in metadata must actually have artwork on the base body.
 *
 * Catches the failure where a sprite is redrawn slightly shorter and the metadata is
 * not updated: the wheels then render detached from the body.
 */
const wheelAlignmentRule: Rule = (asset, context) => {
  if (asset.kind !== 'sprite' || asset.category !== 'vehicle' || context.image === null) return [];
  if (!asset.id.endsWith('_body_right') && !asset.id.endsWith('_body_left')) return [];

  const metadata = asset.ownerId === null ? undefined : context.vehicles.get(asset.ownerId);
  if (metadata === undefined) return [];

  const { image } = context;
  const issues: ValidationIssue[] = [];

  const alphaAt = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return 0;
    return image.pixels[(y * image.width + x) * 4 + 3] as number;
  };

  for (const [index, wheel] of metadata.sprite.wheelCentres.entries()) {
    // Look for body pixels in the arch above the wheel centre rather than at the
    // centre itself, which is often a transparent gap between body and tyre.
    let found = false;
    for (let dy = 1; dy <= 8 && !found; dy++) {
      for (let dx = -3; dx <= 3 && !found; dx++) {
        if (alphaAt(wheel.x + dx, wheel.y - dy) > 0) found = true;
      }
    }
    if (!found) {
      issues.push(
        warning(
          asset,
          'vehicle.wheel_unbacked',
          `no body pixels above wheelCentres[${index}] at (${wheel.x}, ${wheel.y})`,
          'The wheel would render detached from the body. Update the sprite or the metadata so they agree.',
        ),
      );
    }
  }

  return issues;
};

// ---------------------------------------------------------------------------
// Audio (SRS §41.2, CLAUDE.md §5)
// ---------------------------------------------------------------------------

/** Categories whose sounds the engine positions in the world, so must be mono. */
const SPATIAL_AUDIO_PREFIXES = ['sfx_vehicle_', 'sfx_avatar_', 'sfx_prop_', 'sfx_building_'];

const audioRule: Rule = (asset, context) => {
  if (asset.kind !== 'audio') return [];
  const issues: ValidationIssue[] = [];

  if (asset.extension === 'mp3') {
    issues.push(
      error(
        asset,
        'audio.bad_container',
        'mp3 is not an accepted format',
        'Use OGG for runtime audio and WAV for source masters.',
      ),
    );
    return issues;
  }

  let info;
  try {
    info = parseAudio(asset.bytes);
  } catch (cause) {
    issues.push(
      error(
        asset,
        'audio.unreadable',
        cause instanceof AudioParseError ? cause.message : String(cause),
      ),
    );
    return issues;
  }

  if (asset.extension === 'ogg' && info.container !== 'ogg') {
    issues.push(error(asset, 'audio.extension_mismatch', `file is named .ogg but contains ${info.container}`));
  }
  if (asset.extension === 'wav' && info.container !== 'wav') {
    issues.push(error(asset, 'audio.extension_mismatch', `file is named .wav but contains ${info.container}`));
  }

  if (info.container === 'wav' && info.codec !== 'pcm' && info.codec !== 'ieee_float') {
    issues.push(
      warning(asset, 'audio.compressed_master', `WAV master uses ${info.codec} rather than PCM`),
    );
  }

  const shouldBeMono = SPATIAL_AUDIO_PREFIXES.some((prefix) => asset.id.startsWith(prefix));
  const stereoAllowed = matchesAnyGlob(asset.relativePath, context.config.allowStereo);

  if (shouldBeMono && info.channels !== 1 && !stereoAllowed) {
    issues.push(
      error(
        asset,
        'audio.not_mono',
        `${info.channels}-channel audio is positioned spatially by the engine`,
        'Spatially positioned sources must be mono; the engine supplies panning and distance. Stereo is for intentionally-stereo beds only.',
      ),
    );
  }

  if (info.channels === 0 || info.channels > 2) {
    issues.push(error(asset, 'audio.bad_channel_count', `unexpected channel count ${info.channels}`));
  }

  if (info.sampleRateHz !== 44100 && info.sampleRateHz !== 48000) {
    issues.push(
      warning(
        asset,
        'audio.unusual_sample_rate',
        `sample rate is ${info.sampleRateHz} Hz`,
        'Prefer 44100 or 48000 Hz so the Web Audio graph does not resample at load.',
      ),
    );
  }

  return issues;
};

// ---------------------------------------------------------------------------

export const RULES: readonly Rule[] = Object.freeze([
  namingRule,
  spriteFormatRule,
  alphaRule,
  paletteRule,
  vehicleCanvasRule,
  wheelAlignmentRule,
  audioRule,
]);

/**
 * Decode a sprite once so every pixel rule shares the result.
 *
 * Returns the decode failure as an issue rather than throwing: one unreadable file
 * must not hide the problems in the rest of the tree.
 */
export function decodeSprite(asset: AssetFile): {
  image: DecodedPng | null;
  issues: ValidationIssue[];
} {
  if (asset.kind !== 'sprite') return { image: null, issues: [] };

  try {
    return { image: decodePng(asset.bytes), issues: [] };
  } catch (cause) {
    return {
      image: null,
      issues: [
        error(
          asset,
          'sprite.unreadable',
          cause instanceof PngDecodeError ? cause.message : String(cause),
          'Export as a non-interlaced 8-bit PNG.',
        ),
      ],
    };
  }
}
