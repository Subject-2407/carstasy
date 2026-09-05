import { describe, expect, it } from 'vitest';
import type { District, PropScatter } from '../src/generation-profiles.js';
import {
  DEFAULT_PROP_FOOTPRINT_M,
  getGenerationProfile,
  listGenerationProfiles,
  profileAssetIds,
  propFootprintM,
} from '../src/generation-profiles.js';

/** Every line a scatter puts artwork on, its mirror included. */
function linesOf(scatter: PropScatter): readonly string[] {
  return scatter.mirror === undefined ? [scatter.line] : [scatter.line, scatter.mirror.line];
}

/** Which asset ids reach each line of a district, mirrors included. */
function vocabulary(district: District): Map<string, Set<string>> {
  const byLine = new Map<string, Set<string>>();
  for (const scatter of district.props) {
    for (const line of linesOf(scatter)) {
      const ids = byLine.get(line) ?? new Set<string>();
      for (const id of scatter.assetIds) ids.add(id);
      byLine.set(line, ids);
    }
  }
  return byLine;
}

describe('propFootprintM', () => {
  it('falls back to the kind default when a scatter says nothing', () => {
    expect(
      propFootprintM({ kind: 'bench', assetIds: ['x'], line: 'far_walk', spacingM: 10 }),
    ).toBe(DEFAULT_PROP_FOOTPRINT_M.bench);
  });

  it('takes the scatter’s own number when it has one', () => {
    /*
     * The reason the override exists: a parking meter and a billboard are both `sign`
     * and are twelve and eighty-eight pixels wide, so the kind cannot answer for them.
     */
    expect(
      propFootprintM({
        kind: 'sign',
        assetIds: ['env_hollywood_billboard_01'],
        line: 'far_walk',
        spacingM: 200,
        footprintM: 5.5,
      }),
    ).toBe(5.5);
  });

  it('treats zero as an answer rather than as absent', () => {
    // A hedge scattered every six metres is meant to run together into a hedge, and
    // `?? default` would quietly turn that into a hedge with gaps in it.
    expect(
      propFootprintM({
        kind: 'vegetation',
        assetIds: ['env_hollywood_hedge_01'],
        line: 'far_walk',
        spacingM: 6,
        footprintM: 0,
      }),
    ).toBe(0);
  });

  it('lets decals and barriers overlap by default, because that is what they are for', () => {
    expect(DEFAULT_PROP_FOOTPRINT_M.decal).toBe(0);
    expect(DEFAULT_PROP_FOOTPRINT_M.barrier).toBe(0);
  });
});

describe('every generation profile', () => {
  it('never mirrors a scatter onto the line it already stands on', () => {
    for (const profile of listGenerationProfiles()) {
      for (const district of profile.districts) {
        for (const scatter of district.props) {
          if (scatter.mirror === undefined) continue;
          expect(scatter.mirror.line, `${profile.id}/${district.id}`).not.toBe(scatter.line);
        }
      }
    }
  });

  it('mirrors a kerb onto the other kerb and a pavement onto the other pavement', () => {
    // A twin belongs across the street, not across the kerb line — a streetlight
    // mirrored from the far kerb onto the far pavement is two lamps on one side.
    const opposite: Readonly<Record<string, string>> = {
      far_kerb: 'near_kerb',
      near_kerb: 'far_kerb',
      far_walk: 'near_walk',
      near_walk: 'far_walk',
    };
    for (const profile of listGenerationProfiles()) {
      for (const district of profile.districts) {
        for (const scatter of district.props) {
          if (scatter.mirror === undefined) continue;
          expect(scatter.mirror.line, `${profile.id}/${district.id}`).toBe(
            opposite[scatter.line],
          );
        }
      }
    }
  });

  it('keeps a mirror chance a probability', () => {
    for (const profile of listGenerationProfiles()) {
      for (const district of profile.districts) {
        for (const scatter of district.props) {
          const chance = scatter.mirror?.chance;
          if (chance === undefined) continue;
          expect(chance).toBeGreaterThan(0);
          expect(chance).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('still lists a mirrored scatter’s art exactly once', () => {
    // The twin stands the same artwork on the other line, so mirroring must not change
    // what a manifest preloads.
    const ids = profileAssetIds(getGenerationProfile('losangeles_boulevard'));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('env_hollywood_streetlight_01');
    expect(ids).toContain('env_hollywood_streetlight_glow_01');
  });
});

describe('losangeles_boulevard', () => {
  const profile = getGenerationProfile('losangeles_boulevard');

  it('furnishes all four pavement and kerb lines in every district', () => {
    /*
     * The property the whole pass exists for: a street has two pavements and they
     * carry the same kinds of thing. Before this, poles stood on one kerb, hedges on
     * one pavement and benches on the other, so half the street was bare.
     */
    for (const district of profile.districts) {
      const byLine = vocabulary(district);
      for (const line of ['far_walk', 'far_kerb', 'near_kerb', 'near_walk']) {
        expect(byLine.get(line)?.size ?? 0, `${district.id} has nothing on ${line}`).toBeGreaterThan(
          0,
        );
      }
    }
  });

  it('lights and signals both kerbs, at the same positions', () => {
    for (const district of profile.districts) {
      const lights = district.props.filter((scatter) => scatter.kind === 'streetlight');
      expect(lights.length, `${district.id} is unlit`).toBeGreaterThan(0);
      for (const scatter of lights) {
        expect(scatter.mirror, `${district.id} lights one kerb only`).toBeDefined();
      }
    }
  });

  it('keeps the largest signage off the near pavement', () => {
    // The near pavement is in front of the car. A hundred-and-twelve-pixel marquee
    // there is a wall between the camera and the player.
    for (const district of profile.districts) {
      const near = vocabulary(district).get('near_walk') ?? new Set<string>();
      expect([...near], district.id).not.toContain('env_hollywood_billboard_01');
      expect([...near], district.id).not.toContain('env_hollywood_marquee_sign_01');
    }
  });

  it('spaces the two sides of a line differently, so they do not lock-step', () => {
    /*
     * Two scatters of the same artwork at the same spacing on opposite pavements is a
     * mirror image, not a street. Where a district runs the same asset down both
     * sides, the spacings have to differ.
     *
     * Two exemptions, and both are cases where lining up is the correct answer. A
     * `mirror` stands its twin opposite on purpose. And a zero footprint means the
     * sections are meant to run together — the spacing there is the *length of a
     * section*, not a rhythm, so a hedge and a fence use the same number on both sides
     * because a hedge and a fence come in one length. Terrazzo stars are the clearest
     * case: they really are set out on one grid across both pavements, and a Walk of
     * Fame that went out of step halfway across the street would be the error.
     */
    for (const district of profile.districts) {
      const spacings = new Map<string, number[]>();
      for (const scatter of district.props) {
        if (scatter.mirror !== undefined || propFootprintM(scatter) === 0) continue;
        for (const id of scatter.assetIds) {
          const seen = spacings.get(id) ?? [];
          seen.push(scatter.spacingM);
          spacings.set(id, seen);
        }
      }
      for (const [id, seen] of spacings) {
        if (seen.length < 2) continue;
        expect(new Set(seen).size, `${district.id}/${id} repeats spacing ${seen[0]}`).toBe(
          seen.length,
        );
      }
    }
  });

  it('orders each district’s scatters so the street wins and the litter gives way', () => {
    /*
     * Scatter order is the overlap priority (`District.props`), so the first entry is
     * whatever the street cannot do without. If a decal ever sorted above the lighting
     * the lamps would start disappearing under gum spots.
     */
    for (const district of profile.districts) {
      expect(district.props[0]?.kind, district.id).toBe('streetlight');
      const lastKind = district.props[district.props.length - 1]?.kind;
      expect(lastKind, district.id).toBe('decal');
    }
  });
});
