import { describe, expect, it, vi } from 'vitest';
import type { InteriorDefinition } from '@carstasy/region-schema';
import { InteriorLoader, InteriorLoadError } from '../src/game/interior-loader.js';

function room(id: string, overrides: Partial<InteriorDefinition> = {}): InteriorDefinition {
  return {
    schemaVersion: 1,
    id,
    areaId: 'testville_main',
    buildingId: 'building_garage',
    displayName: id,
    startM: 0,
    endM: 20,
    floorY: 0,
    depthM: 4,
    heightM: 5,
    assetId: `${id}_backdrop`,
    acousticZone: 'garage',
    doors: [{ id: `${id}_door`, xM: 2, standY: 0, facing: -1, exitsToSpawnPointId: `${id}_exit` }],
    fixtures: [],
    ...overrides,
  };
}

/** A fetcher that resolves after a turn of the event loop, counting its calls. */
function fetcher(): InteriorFetcherSpy {
  const calls: string[] = [];
  const fetch = vi.fn(async (id: string) => {
    calls.push(id);
    await Promise.resolve();
    return room(id);
  });
  return Object.assign(fetch, { calls });
}

type InteriorFetcherSpy = ReturnType<typeof vi.fn> & { calls: string[] };

describe('InteriorLoader', () => {
  it('fetches once and serves the rest from cache', () => {
    const fetch = fetcher();
    const loader = new InteriorLoader({ fetch });

    return loader.load('a').then(async (first) => {
      expect(await loader.load('a')).toBe(first);
      expect(fetch.calls).toEqual(['a']);
      expect(loader.isLoaded('a')).toBe(true);
      expect(loader.peek('a')).toBe(first);
    });
  });

  it('shares a request already in flight', async () => {
    /*
     * Walking into a door twice in two frames must not fetch twice. Without this the
     * second request also wins the race sometimes, and the loader ends up caching a
     * different object than the one the first caller is already using.
     */
    const fetch = fetcher();
    const loader = new InteriorLoader({ fetch });
    const [first, second] = await Promise.all([loader.load('a'), loader.load('a')]);
    expect(fetch.calls).toEqual(['a']);
    expect(first).toBe(second);
  });

  it('does not cache a failure', async () => {
    /*
     * A dropped connection must not permanently break one shop. Caching the rejected
     * promise is the natural way to write this and it is exactly wrong.
     */
    let attempt = 0;
    const loader = new InteriorLoader({
      fetch: async (id) => {
        attempt++;
        if (attempt === 1) throw new Error('network');
        return room(id);
      },
    });

    await expect(loader.load('a')).rejects.toThrow('network');
    expect(loader.isLoaded('a')).toBe(false);
    await expect(loader.load('a')).resolves.toMatchObject({ id: 'a' });
    expect(attempt).toBe(2);
  });

  it('rejects an interior that is not the one that was asked for', async () => {
    const loader = new InteriorLoader({ fetch: async () => room('somewhere_else') });
    await expect(loader.load('a')).rejects.toBeInstanceOf(InteriorLoadError);
  });

  it('rejects a room with no way out rather than letting a player into it', async () => {
    // A malformed interior that reaches the renderer is a softlock, and it presents as
    // a bug in the avatar rather than as a data error.
    const loader = new InteriorLoader({ fetch: async (id) => room(id, { doors: [] }) });
    await expect(loader.load('a')).rejects.toThrow(/no doors/);
  });

  it('can be told not to validate', async () => {
    const loader = new InteriorLoader({
      fetch: async (id) => room(id, { doors: [] }),
      validate: false,
    });
    await expect(loader.load('a')).resolves.toMatchObject({ id: 'a' });
  });

  it('evicts least recently used once it is full', async () => {
    const loader = new InteriorLoader({ fetch: fetcher(), cacheSize: 2 });
    await loader.load('a');
    await loader.load('b');
    await loader.load('a'); // a is now the most recent.
    await loader.load('c');

    expect(loader.isLoaded('b')).toBe(false);
    expect(loader.loadedIds).toEqual(['a', 'c']);
  });

  it('never evicts the room the player is standing in', async () => {
    /*
     * The one thing the cache must never do. A cache of one plus a player indoors is
     * not an unreasonable configuration, and unloading the floor under them is not a
     * recoverable state.
     */
    const loader = new InteriorLoader({ fetch: fetcher(), cacheSize: 1 });
    await loader.load('a');
    loader.pin('a');
    await loader.load('b');
    await loader.load('c');

    expect(loader.isLoaded('a')).toBe(true);
  });

  it('keeps the pinned room on clear and drops the rest', async () => {
    const loader = new InteriorLoader({ fetch: fetcher(), cacheSize: 8 });
    await loader.load('a');
    await loader.load('b');
    loader.pin('b');
    loader.clear();
    expect(loader.loadedIds).toEqual(['b']);
  });

  it('swallows a failed prefetch, because the door still works', async () => {
    const loader = new InteriorLoader({
      fetch: async () => {
        throw new Error('offline');
      },
    });
    await expect(loader.prefetch('a')).resolves.toBeUndefined();
    expect(loader.isLoaded('a')).toBe(false);
  });
});
