import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FIXTURE_REACH_M,
  arrivalAt,
  clampToInterior,
  doorInReach,
  floorBand,
  nearestFixture,
  reachableFixtures,
  validateInterior,
  validateRegionInteriors,
} from '../src/index.js';
import type { InteriorDefinition, RegionDefinition, SpawnPoint } from '../src/index.js';
import { validRegion } from './fixture.js';

function garage(overrides: Partial<InteriorDefinition> = {}): InteriorDefinition {
  return {
    schemaVersion: 1,
    id: 'interior_testville_garage',
    regionId: 'testville',
    buildingId: 'building_garage',
    displayName: 'Meridian Garage',
    startM: 0,
    endM: 20,
    floorY: 0,
    depthM: 4,
    heightM: 5,
    assetId: 'interior_testville_garage_001',
    acousticZone: 'garage',
    ambientScale: 0.6,
    doors: [
      { id: 'spawn_garage_exit', xM: 2, standY: 0, facing: -1, exitsToSpawnPointId: 'spawn_garage_exit' },
    ],
    fixtures: [
      { id: 'fixture_storage', service: 'garage_storage', xM: 10, standY: 0 },
      { id: 'fixture_workbench', service: 'garage_upgrade', xM: 16, standY: 0, promptRadiusM: 3 },
    ],
    ...overrides,
  };
}

/** The shop the fixture region's other enterable building opens onto. */
function shop(): InteriorDefinition {
  return garage({
    id: 'interior_testville_shop',
    buildingId: 'building_shop',
    displayName: 'Corner Shop',
    assetId: 'interior_testville_shop_001',
    acousticZone: 'interior',
    doors: [
      { id: 'spawn_shop_exit', xM: 2, standY: 0, facing: -1, exitsToSpawnPointId: 'spawn_shop_exit' },
    ],
    fixtures: [],
  });
}

/**
 * The region with an interior-exit spawn for each of its doors.
 *
 * Both, not just the garage: the fixture region has two enterable buildings, and a
 * cross-check that only supplied one interior would fail for the right reason and make
 * the passing case unwritable.
 */
function regionWithExits(): RegionDefinition {
  const region = structuredClone(validRegion()) as RegionDefinition & { spawnPoints: SpawnPoint[] };
  region.spawnPoints.push(
    {
      id: 'spawn_garage_exit',
      kind: 'interior_exit',
      xM: 52,
      yM: -3,
      facing: 1,
      fromInteriorId: 'interior_testville_garage',
    },
    {
      id: 'spawn_shop_exit',
      kind: 'interior_exit',
      xM: 108,
      yM: -3,
      facing: 1,
      fromInteriorId: 'interior_testville_shop',
    },
  );
  return region;
}

describe('interior geometry', () => {
  it('walks the floor band and keeps an avatar inside the room', () => {
    const room = garage();
    expect(floorBand(room)).toEqual({ topY: -2, bottomY: 2 });
    expect(clampToInterior(room, 900, 900)).toEqual({ xM: 20, yM: 2 });
    expect(clampToInterior(room, -5, -5)).toEqual({ xM: 0, yM: -2 });
  });

  it('offers a fixture only within its reach, nearest first', () => {
    const room = garage();
    // Storage takes the 1.5 m default and reaches 8.5..11.5; the workbench declares
    // three metres and reaches 13..19. Twelve is out of both.
    expect(nearestFixture(room, 10)?.fixture.id).toBe('fixture_storage');
    expect(nearestFixture(room, 12)).toBeNull();
    expect(nearestFixture(room, 14)?.fixture.id).toBe('fixture_workbench');
    expect(DEFAULT_FIXTURE_REACH_M).toBe(1.5);
  });

  it('orders overlapping fixtures by distance', () => {
    const crowded = garage({
      fixtures: [
        { id: 'far', service: 'a', xM: 12, standY: 0, promptRadiusM: 6 },
        { id: 'near', service: 'b', xM: 10.5, standY: 0, promptRadiusM: 6 },
      ],
    });
    expect(reachableFixtures(crowded, 10).map((entry) => entry.fixture.id)).toEqual(['near', 'far']);
  });

  it('finds the door to leave by, and the one to arrive at', () => {
    const room = garage();
    expect(doorInReach(room, 2)?.id).toBe('spawn_garage_exit');
    expect(doorInReach(room, 10)).toBeNull();
    expect(arrivalAt(room)?.id).toBe('spawn_garage_exit');
    expect(arrivalAt(room, 'spawn_garage_exit')?.xM).toBe(2);
    expect(arrivalAt(room, 'spawn_nowhere')).toBeNull();
  });
});

describe('validateInterior', () => {
  it('passes a well-formed room', () => {
    expect(validateInterior(garage())).toEqual([]);
  });

  it('rejects a room with no way out', () => {
    // A player who walked in would have no way out, which is a softlock rather than a
    // room — and it presents as a bug in the avatar, not in the data.
    const codes = validateInterior(garage({ doors: [] })).map((issue) => issue.code);
    expect(codes).toContain('interior.no_doors');
  });

  it('rejects a door or fixture outside the room', () => {
    expect(
      validateInterior(garage({ doors: [{ id: 'd', xM: 90, standY: 0, facing: 1, exitsToSpawnPointId: 's' }] })).map(
        (issue) => issue.code,
      ),
    ).toContain('interior.door_outside');

    expect(
      validateInterior(garage({ fixtures: [{ id: 'f', service: 'x', xM: -5, standY: 0 }] })).map(
        (issue) => issue.code,
      ),
    ).toContain('interior.fixture_outside');
  });

  it('rejects duplicate ids and a fixture with no service', () => {
    const broken = garage({
      fixtures: [
        { id: 'same', service: 'a', xM: 5, standY: 0 },
        { id: 'same', service: '', xM: 6, standY: 0 },
      ],
    });
    const codes = validateInterior(broken).map((issue) => issue.code);
    expect(codes).toContain('interior.duplicate_fixture');
    expect(codes).toContain('interior.fixture_without_service');
  });

  it('rejects a room with no size and an ambient scale outside 0..1', () => {
    const codes = validateInterior(garage({ depthM: 0, ambientScale: 3 })).map((i) => i.code);
    expect(codes).toContain('interior.bad_size');
    expect(codes).toContain('interior.bad_ambient');
  });
});

describe('validateRegionInteriors', () => {
  it('passes a region and the interiors it opens onto', () => {
    expect(validateRegionInteriors(regionWithExits(), [garage(), shop()])).toEqual([]);
  });

  it('rejects a door that opens onto an interior nobody supplied', () => {
    // A player walking through would arrive nowhere.
    const codes = validateRegionInteriors(regionWithExits(), [garage()]).map((issue) => issue.code);
    expect(codes).toContain('interior.missing');
  });

  it('rejects an interior belonging to another region or another building', () => {
    const wrong = validateRegionInteriors(regionWithExits(), [
      garage({ regionId: 'tokyo', buildingId: 'building_imaginary' }),
      shop(),
    ]).map((issue) => issue.code);
    expect(wrong).toContain('interior.wrong_region');
    expect(wrong).toContain('interior.unknown_building');
  });

  it('rejects a door leading to a spawn point that is not an exit', () => {
    /*
     * A player leaving a shop should not land on an event starting grid. The spawn and
     * the door have to agree about being each other's counterpart, in both directions.
     */
    const codes = validateRegionInteriors(regionWithExits(), [
      garage({
        doors: [{ id: 'd', xM: 2, standY: 0, facing: -1, exitsToSpawnPointId: 'spawn_default' }],
      }),
      shop(),
    ]).map((issue) => issue.code);
    expect(codes).toContain('interior.exit_not_an_exit');
  });

  it('rejects an exit spawn that names a different interior', () => {
    const region = regionWithExits() as RegionDefinition & { spawnPoints: SpawnPoint[] };
    region.spawnPoints[3]!.fromInteriorId = 'interior_somewhere_else';
    const codes = validateRegionInteriors(region, [garage(), shop()]).map((issue) => issue.code);
    expect(codes).toContain('interior.exit_mismatch');
  });

  it('warns about an interior nothing opens onto', () => {
    // It would be shipped and never reachable.
    const result = validateRegionInteriors(regionWithExits(), [
      garage(),
      shop(),
      garage({ id: 'interior_orphan', doors: [] }),
    ]);
    expect(result.filter((i) => i.severity === 'warning').map((i) => i.code)).toContain(
      'interior.orphaned',
    );
  });
});
