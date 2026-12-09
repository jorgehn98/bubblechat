// Violation: a destructured dynamic import names what it takes.
export async function dynamic() {
  const { open, ledger } = await import("@/cores/vault");
  return [open, ledger];
}
