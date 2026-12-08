// @ts-nocheck
import { low } from "@/cores/low";
// Violations: past the public surface, and into another core's internal folder.
import { service } from "@/cores/low/service";
import { helper } from "../low/internal/helper";

export { a } from "./a";
export const high = [low, service, helper];
