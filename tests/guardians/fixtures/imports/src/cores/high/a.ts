// @ts-nocheck
// Violation: a cycle made of a re-export and a type-only import.
export { b } from "./b";
export const a = 1;
