import { requireAdmin } from "../_auth/access";

export default async function Page() {
  const scope = await requireAdmin();
  async function act(): Promise<string> {
    "use server";
    return scope;
  }
  return act;
}
