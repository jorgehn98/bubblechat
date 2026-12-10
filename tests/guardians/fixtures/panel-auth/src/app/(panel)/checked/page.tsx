import { listClients } from "@/cores/clients";

import { requireAdmin } from "../_auth/access";

// Awaiting the route's own params first is fine.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const scope = await requireAdmin();
  return listClients(scope, id);
}

export const dynamic = "force-dynamic";
