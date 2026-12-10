import { listClients } from "@/cores/clients";

export default async function Page() {
  return listClients("anyone", "");
}
