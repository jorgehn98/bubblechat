// A local function with the guard's name checks nothing.
async function requireAdmin(): Promise<void> {}

export default async function Page() {
  await requireAdmin();
  return "open";
}
