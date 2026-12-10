/**
 * A counter of uploads being read and processed at once, in this process, across the catalogue and the
 * knowledge routes. Reading and parsing or extracting a 20 MB file costs memory and a good share of a
 * second, so a few at a time are enough and the rest are told to try again, without their body being read.
 * A user holds at most one place: with two global places, two slow uploads of one account would otherwise
 * leave every other client without uploads.
 */
export interface Slots {
  /**
   * A release function when there is room and `owner` holds no place yet (call it exactly once, in a
   * `finally`), else null.
   */
  tryAcquire(owner: string): (() => void) | null;
}

/** At most this many uploads are read and parsed at once. */
export const MAX_PARALLEL_UPLOADS = 2;

export function createSlots(max: number): Slots {
  const held = new Set<string>();
  return {
    tryAcquire(owner) {
      if (held.size >= max || held.has(owner)) return null;
      held.add(owner);
      let released = false;
      return () => {
        // A second call must not free another upload's place.
        if (released) return;
        released = true;
        held.delete(owner);
      };
    },
  };
}

/** The routes': one set per process, which is also the instance (one replica), shared by every upload route. */
export const uploadSlots = createSlots(MAX_PARALLEL_UPLOADS);
