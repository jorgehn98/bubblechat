// Violation: a computed key does not name its channel.
const key = "payout";
const { [key]: taken } = await import("@/cores/vault");

export const computed = taken;
