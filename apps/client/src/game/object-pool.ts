/**
 * A fixed-discipline object pool (P2-T5, SRS §45).
 *
 * Streaming a world means creating and destroying the same kinds of object over and
 * over as the camera moves. Doing that literally makes the garbage collector run
 * during play, and a collection pause in a driving game is felt: the car is still
 * moving while nothing is drawn.
 *
 * So objects are borrowed and returned rather than made and thrown away. The pool is
 * deliberately dumb — it holds idle objects and hands them back — and it knows nothing
 * about Phaser, which is what lets the streamer that uses it be tested without a
 * browser.
 *
 * `reset` is the whole contract. An object coming back out of the pool carries
 * whatever state the last user left on it, and the single most common pooling bug is
 * a recycled object that is still invisible, still tinted, or still at the old
 * position for one frame.
 */

export interface ObjectPoolOptions<T> {
  /** Make a new object. Called only when the pool is empty. */
  create: () => T;
  /** Return an object to a known-good state before it is handed out again. */
  reset: (object: T) => void;
  /**
   * Called when an object is dropped instead of being kept, because the pool is full.
   * A Phaser object's `destroy` goes here; without it the pool leaks display objects.
   */
  dispose?: (object: T) => void;
  /**
   * Objects to build up front, before anything asks.
   *
   * Worth setting to roughly a screenful: the alternative is allocating the first
   * screenful during the first second of play, which is exactly when a stutter is
   * most obvious.
   */
  prewarm?: number;
  /**
   * Most idle objects to keep. Beyond this, returned objects are disposed.
   *
   * A cap matters because a pool without one grows to the worst case the session ever
   * saw and never gives it back — a single drive through the densest part of a region
   * would hold that much memory for the rest of the session.
   */
  maxIdle?: number;
}

export class ObjectPool<T> {
  private readonly idle: T[] = [];
  private readonly options: ObjectPoolOptions<T>;
  private liveCount = 0;
  private createdCount = 0;

  constructor(options: ObjectPoolOptions<T>) {
    this.options = options;
    for (let index = 0; index < (options.prewarm ?? 0); index++) {
      this.idle.push(this.build());
    }
  }

  private build(): T {
    this.createdCount++;
    return this.options.create();
  }

  /** Borrow an object, reset and ready to use. */
  acquire(): T {
    const object = this.idle.pop() ?? this.build();
    this.options.reset(object);
    this.liveCount++;
    return object;
  }

  /** Give an object back. Kept if there is room, disposed if not. */
  release(object: T): void {
    this.liveCount = Math.max(0, this.liveCount - 1);
    const maxIdle = this.options.maxIdle;
    if (maxIdle !== undefined && this.idle.length >= maxIdle) {
      this.options.dispose?.(object);
      return;
    }
    this.idle.push(object);
  }

  /** Give several back. */
  releaseAll(objects: Iterable<T>): void {
    for (const object of objects) this.release(object);
  }

  /** Objects currently borrowed. */
  get live(): number {
    return this.liveCount;
  }

  /** Objects waiting to be borrowed. */
  get available(): number {
    return this.idle.length;
  }

  /**
   * How many objects have ever been made.
   *
   * The number that says whether the pool is working. If it keeps climbing during
   * steady-state play, something is acquiring without releasing.
   */
  get created(): number {
    return this.createdCount;
  }

  /** Dispose every idle object. Live ones are the caller's problem. */
  drain(): void {
    for (const object of this.idle) this.options.dispose?.(object);
    this.idle.length = 0;
  }
}
