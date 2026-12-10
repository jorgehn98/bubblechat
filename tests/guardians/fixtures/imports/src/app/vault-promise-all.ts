// Violation, pinned as it is: destructuring the result of Promise.all is not destructuring the import.
export const both = async () => {
  const [{ open }, { ledger }] = await Promise.all([import("@/cores/vault"), import("@/cores/vault")]);
  return [open, ledger];
};
