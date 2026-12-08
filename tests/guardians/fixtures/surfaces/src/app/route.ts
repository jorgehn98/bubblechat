// @ts-nocheck
import { low } from "@/cores/low";
// Violation: a route reaches a core past its index.ts.
import { service } from "@/cores/low/service";

export const GET = () => [low, service];
