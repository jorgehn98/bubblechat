// @ts-nocheck
// Violations: neither resolves.
import { x } from "@/missing";
import { y } from "./nope";

export const broken = [x, y];
