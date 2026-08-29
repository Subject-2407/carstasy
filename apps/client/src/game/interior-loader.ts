/**
 * Loading interiors on demand (P2-T8, SRS §23.3).
 *
 * An interior is fetched the first time someone opens its door and kept for a while
 * afterwards, because the most common thing a player does after leaving a garage is
 * go back into it.
 *
 * The fetch itself is injected. That is not indirection for its own sake: in Phase 2
 * an interior is a file next to the region, in Phase 8 it comes from the API, and in a
 * test it is a plain object. None of those should change this file, and none of them
 * should stop it being testable without a network.
 *
 * Three behaviours are worth naming because each one is a bug people write by hand.
 * Concurrent requests for the same interior share a single fetch, so walking into a
 * door twice in two frames does not fetch twice. A failed load is *not* cached, so a
 * dropped connection does not permanently break one shop. And eviction is
 * least-recently-used with the currently-occupied interior pinned, because evicting
 * the room the player is standing in is the one thing the cache must never do.
 */

import { validateInterior } from '@carstasy/region-schema';
import type { InteriorDefinition } from '@carstasy/region-schema';
import type { InteriorId } from '@carstasy/shared-types';

/** How many interiors to keep once the player has left them. */
export const DEFAULT_INTERIOR_CACHE_SIZE = 4;

export type InteriorFetcher = (id: InteriorId) => Promise<InteriorDefinition>;

export interface InteriorLoaderOptions {
  fetch: InteriorFetcher;
  /** Most interiors to keep loaded. */
  cacheSize?: number;
  /**
   * Whether to run the schema validator on a freshly-loaded interior.
   *
   * On by default. A malformed interior that reaches the renderer produces a room with
   * no way out, which presents as a softlock rather than as a data error — far better
   * to reject it at the door with a message naming the fault.
   */
  validate?: boolean;
}

export class InteriorLoadError extends Error {
  constructor(
    readonly interiorId: InteriorId,
    message: string,
  ) {
    super(message);
    this.name = 'InteriorLoadError';
  }
}

export class InteriorLoader {
  private readonly cache = new Map<InteriorId, InteriorDefinition>();
  private readonly inFlight = new Map<InteriorId, Promise<InteriorDefinition>>();
  /** Most recently used last, so the head of the list is the eviction candidate. */
  private readonly recency: InteriorId[] = [];
  private pinned: InteriorId | null = null;

  private readonly fetcher: InteriorFetcher;
  private readonly cacheSize: number;
  private readonly shouldValidate: boolean;

  constructor(options: InteriorLoaderOptions) {
    this.fetcher = options.fetch;
    this.cacheSize = options.cacheSize ?? DEFAULT_INTERIOR_CACHE_SIZE;
    this.shouldValidate = options.validate ?? true;
  }

  /** An already-loaded interior, without touching the network. */
  peek(id: InteriorId): InteriorDefinition | null {
    return this.cache.get(id) ?? null;
  }

  isLoaded(id: InteriorId): boolean {
    return this.cache.has(id);
  }

  /** Interiors currently held, least recently used first. */
  get loadedIds(): readonly InteriorId[] {
    return [...this.recency];
  }

  private touch(id: InteriorId): void {
    const at = this.recency.indexOf(id);
    if (at >= 0) this.recency.splice(at, 1);
    this.recency.push(id);
  }

  private evictIfNeeded(): void {
    while (this.recency.length > this.cacheSize) {
      /*
       * Skip the pinned interior wherever it is in the list. Evicting the room the
       * player is standing in would unload the floor under them, and a cache size of
       * one plus a player indoors is not an unreasonable configuration.
       */
      const victim = this.recency.find((id) => id !== this.pinned);
      if (victim === undefined) return;
      this.recency.splice(this.recency.indexOf(victim), 1);
      this.cache.delete(victim);
    }
  }

  /** Load an interior, from cache when it is already there. */
  async load(id: InteriorId): Promise<InteriorDefinition> {
    const cached = this.cache.get(id);
    if (cached !== undefined) {
      this.touch(id);
      return cached;
    }

    // Share a request already in flight rather than starting a second one.
    const pending = this.inFlight.get(id);
    if (pending !== undefined) return pending;

    const request = this.fetcher(id)
      .then((interior) => {
        if (interior.id !== id) {
          throw new InteriorLoadError(id, `fetched interior declares id "${interior.id}"`);
        }
        if (this.shouldValidate) {
          const errors = validateInterior(interior).filter((issue) => issue.severity === 'error');
          if (errors.length > 0) {
            throw new InteriorLoadError(
              id,
              `interior "${id}" is invalid: ${errors.map((issue) => issue.message).join('; ')}`,
            );
          }
        }
        this.cache.set(id, interior);
        this.touch(id);
        this.evictIfNeeded();
        return interior;
      })
      .finally(() => {
        // Cleared either way. A failure that stayed in flight would make one bad
        // connection break that shop for the rest of the session.
        this.inFlight.delete(id);
      });

    this.inFlight.set(id, request);
    return request;
  }

  /**
   * Mark an interior as occupied, so it survives eviction.
   *
   * Pass `null` on leaving. Only one can be pinned: a player is in one room.
   */
  pin(id: InteriorId | null): void {
    this.pinned = id;
    if (id !== null && this.cache.has(id)) this.touch(id);
  }

  /** Fetch an interior into the cache without waiting for it to be needed. */
  async prefetch(id: InteriorId): Promise<void> {
    try {
      await this.load(id);
    } catch {
      // A prefetch that fails is not an error — the door still works, it will simply
      // pause on the way through.
    }
  }

  /** Drop everything but the pinned interior. */
  clear(): void {
    for (const id of [...this.recency]) {
      if (id === this.pinned) continue;
      this.recency.splice(this.recency.indexOf(id), 1);
      this.cache.delete(id);
    }
  }
}
