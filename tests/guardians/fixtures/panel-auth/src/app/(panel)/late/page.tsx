import { listClients } from "@/cores/clients";

import { requireAdmin } from "../_auth/access";

export default async function Page() {
  const clients = await listClients("anyone", "");
  await requireAdmin();
  return clients;
}
