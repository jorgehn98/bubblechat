// Violations: none of these says which channels it takes, and vault restricts some of them.
import * as vault from "@/cores/vault";
// Fine: low restricts nothing.
import * as low from "@/cores/low";

export * from "@/cores/vault";
export const whole = async () => [vault, low, await import("@/cores/vault")];
