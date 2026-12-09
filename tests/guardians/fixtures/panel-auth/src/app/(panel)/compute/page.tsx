import { requireAdmin } from "../_auth/access";

function backTo(id: string): string {
  return `/clients/${encodeURIComponent(id)}`;
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = backTo(id);
  await requireAdmin();
  return path;
}
