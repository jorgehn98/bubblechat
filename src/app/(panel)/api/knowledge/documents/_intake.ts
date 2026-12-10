import { createSlots } from "../../_slots";

/** A user has one upload being received at a time: a slow body of one account cannot hold several places. No cap across users here. */
export const userUploads = createSlots(Number.POSITIVE_INFINITY);

/** Uploads read and stored at once: a 20 MB body is held in memory a few times over while it is received. */
export const READS_AT_ONCE = 2;

export interface Turns {
  /** Waits for a turn, first come first served, and resolves to a release function (call it exactly once, in a `finally`). */
  take(): Promise<() => void>;
}

/**
 * A line for receiving uploads: at most `max` at once, and the rest wait without their body being read, so
 * nobody is refused for coming at the same moment as others. Extracting what they carry is a different queue
 * (KNO-D2): by the time a body is read here, its file only has to be stored.
 */
export function createTurns(max: number): Turns {
  let running = 0;
  const waiting: (() => void)[] = [];
  return {
    async take() {
      if (running >= max) await new Promise<void>((resolve) => waiting.push(resolve));
      else running += 1;
      let released = false;
      return () => {
        // A second call must not hand the place over twice.
        if (released) return;
        released = true;
        // The next in line inherits the place; the count only drops when nobody waits.
        const next = waiting.shift();
        if (next) next();
        else running -= 1;
      };
    },
  };
}

export const readTurns = createTurns(READS_AT_ONCE);
