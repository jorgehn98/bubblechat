import { redirect } from "next/navigation";

import { requireScope } from "./_auth/access";

/** The admin lands on the clients, a client user on its own client. */
export default async function Home() {
  const { scope } = await requireScope("/");
  redirect(scope.kind === "admin" ? "/clients" : "/account");
}