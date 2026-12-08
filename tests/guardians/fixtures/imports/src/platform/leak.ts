// @ts-nocheck
// Violation: the platform reaches a core (through a literal dynamic import and the alias).
export const leak = () => import("@/cores/low");
