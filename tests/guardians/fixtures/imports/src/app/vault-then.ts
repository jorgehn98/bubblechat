// Violation, pinned as it is: a promise chain is not destructured, so its names cannot be told.
export const lazy = import("@/cores/vault").then((module) => module.payout);
