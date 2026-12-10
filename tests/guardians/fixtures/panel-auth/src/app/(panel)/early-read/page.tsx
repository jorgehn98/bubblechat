import * as clients from "@/cores/clients";

import { requireScope } from "../_auth/access";

// Not awaited, but the read starts before the check.
export default async function Page() {
  const pending = clients.listClients("anyone", "");
  const scope = await requireScope();
  return [scope, await pending];
}
