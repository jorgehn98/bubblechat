// @ts-nocheck
// Violation: a type-only import still points upwards.
import type { high } from "../high";

export type Up = typeof high;
