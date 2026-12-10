import { requireAdmin } from "../_auth/access";

export default async function Page({ searchParams }: { searchParams: Promise<{ check?: string }> }) {
  const query = await searchParams;
  if (query.check) await requireAdmin();
  return "open";
}
