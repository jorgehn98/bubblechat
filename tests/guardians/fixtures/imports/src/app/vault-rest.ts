// Violation: a rest element takes whatever is left.
const { open, ...rest } = await import("@/cores/vault");

export const taken = [open, rest];
