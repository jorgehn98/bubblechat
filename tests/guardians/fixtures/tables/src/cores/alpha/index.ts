// @ts-nocheck
// Violation: even an allowed dependency (core to platform) may not import another owner's schema.
import { events } from "../../platform/schema";

export const useEvents = events;
