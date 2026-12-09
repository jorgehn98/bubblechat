import { safeErrorCode } from "@/platform/db";
import { record, type EventInput } from "@/platform/events";

/**
 * Records an event from a place that is already handling something else (a catch block, the end of the
 * purge). A failed write is logged with its code and nothing more, and an invalid event is a bug, not a
 * reason to lose the error or the step being reported on, so neither is allowed to throw from here.
 */
export async function noteEvent(event: EventInput): Promise<void> {
  try {
    await record(event);
  } catch (error) {
    console.error(`Could not record event ${event.code}: ${safeErrorCode(error)}`);
  }
}
