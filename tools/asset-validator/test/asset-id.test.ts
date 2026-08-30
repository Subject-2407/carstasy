import { describe, expect, it } from 'vitest';
import { ASSET_ID_PATTERN, deriveAssetIdentity } from '../src/asset-id.js';
import { globToRegExp, matchesAnyGlob } from '../src/glob.js';

const idOf = (path: string): string | null => deriveAssetIdentity(path)?.id ?? null;

describe('deriveAssetIdentity', () => {
  it('reconciles the asset naming convention with the asset naming convention', () => {
    // These are the two halves of the same convention, not competing schemes.
    expect(idOf('vehicles/vehicle_sedan_001/sprites/base/body_right.png')).toBe(
      'vehicle_sedan_001_body_right',
    );
    expect(idOf('vehicles/vehicle_sedan_001/sprites/components/bumper_front/bumper_front_02.png')).toBe(
      'vehicle_sedan_001_bumper_front_bumper_front_02',
    );
  });

  it('namespaces audio with sfx_ as the asset naming convention specifies', () => {
    expect(idOf('vehicles/vehicle_sedan_001/audio/engine/high_01.ogg')).toBe(
      'sfx_vehicle_sedan_001_engine_high_01',
    );
  });

  it('namespaces music separately from sound effects', () => {
    expect(idOf('music/losangeles_drive_01.ogg')).toBe('music_losangeles_drive_01');
  });

  it('leaves an already-canonical flat name alone', () => {
    expect(idOf('roads/road_asphalt_lane_03.png')).toBe('road_asphalt_lane_03');
    expect(idOf('buildings/building_losangeles_shop_003.png')).toBe(
      'building_losangeles_shop_003',
    );
  });

  it('adds the category token when the filename omits it', () => {
    expect(idOf('props/palm_tall_01.png')).toBe('prop_palm_tall_01');
  });

  it('identifies the owning entity directory', () => {
    expect(deriveAssetIdentity('vehicles/vehicle_sedan_001/sprites/base/body_right.png')?.ownerId).toBe(
      'vehicle_sedan_001',
    );
    expect(deriveAssetIdentity('roads/road_asphalt_lane_03.png')?.ownerId).toBeNull();
  });

  it('drops a brand grouping folder ahead of the model directory', () => {
    // `vehicles/<brand>/<model_id>/...` groups a manufacturer's lineup for humans
    // browsing the tree. The model id is already globally unique, so the brand
    // folder contributes nothing to the id or the owner — same treatment as a
    // structural folder like `sprites/` or `base/`.
    const identity = deriveAssetIdentity(
      'vehicles/meridian/vehicle_sedan_001/sprites/base/body_right.png',
    );
    expect(identity?.id).toBe('vehicle_sedan_001_body_right');
    expect(identity?.ownerId).toBe('vehicle_sedan_001');

    expect(idOf('vehicles/meridian/vehicle_sedan_001/audio/engine/high_01.ogg')).toBe(
      'sfx_vehicle_sedan_001_engine_high_01',
    );
  });

  it('classifies file kinds', () => {
    expect(deriveAssetIdentity('roads/road_a.png')?.kind).toBe('sprite');
    expect(deriveAssetIdentity('audio/rain_01.ogg')?.kind).toBe('audio');
    expect(deriveAssetIdentity('vehicles/vehicle_sedan_001/metadata/vehicle.json')?.kind).toBe(
      'metadata',
    );
  });

  it('returns null outside a recognised asset root', () => {
    expect(deriveAssetIdentity('nonsense/thing.png')).toBeNull();
    expect(deriveAssetIdentity('loose.png')).toBeNull();
  });

  it('produces ids that satisfy the asset naming convention', () => {
    for (const path of [
      'vehicles/vehicle_sedan_001/sprites/base/body_left.png',
      'vehicles/vehicle_sedan_001/audio/tires/skid_01.ogg',
      'roads/road_asphalt_lane_03.png',
      'environment/sky/gradient_01.png',
      'regions/losangeles/downtown_01.png',
    ]) {
      expect(ASSET_ID_PATTERN.test(idOf(path) as string), path).toBe(true);
    }
  });
});

describe('globToRegExp', () => {
  it('matches within a single segment for *', () => {
    expect(globToRegExp('VFX/*.png').test('VFX/smear.png')).toBe(true);
    expect(globToRegExp('VFX/*.png').test('VFX/nested/smear.png')).toBe(false);
  });

  it('crosses segments for **', () => {
    expect(globToRegExp('VFX/**').test('VFX/a/b/c.png')).toBe(true);
    expect(globToRegExp('vehicles/**/special/**').test('vehicles/v1/audio/special/x.ogg')).toBe(true);
  });

  it('lets a/**/b also match a/b', () => {
    expect(globToRegExp('a/**/b.png').test('a/b.png')).toBe(true);
    expect(globToRegExp('a/**/b.png').test('a/x/y/b.png')).toBe(true);
  });

  it('matches exactly one character for ?', () => {
    expect(globToRegExp('road_0?.png').test('road_01.png')).toBe(true);
    expect(globToRegExp('road_0?.png').test('road_012.png')).toBe(false);
  });

  it('escapes regex metacharacters in literal text', () => {
    expect(globToRegExp('a.b.png').test('a.b.png')).toBe(true);
    expect(globToRegExp('a.b.png').test('axbxpng')).toBe(false);
  });
});

describe('matchesAnyGlob', () => {
  it('treats an empty or missing list as matching nothing', () => {
    expect(matchesAnyGlob('anything.png', undefined)).toBe(false);
    expect(matchesAnyGlob('anything.png', [])).toBe(false);
  });

  it('matches when any pattern matches', () => {
    expect(matchesAnyGlob('VFX/a.png', ['UI/**', 'VFX/**'])).toBe(true);
  });
});
