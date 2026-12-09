import { notFound } from "next/navigation";

import { requireScope } from "../_auth/access";
import { type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { contactsHref, readQuery } from "./_query";
import { ContactsList } from "./ContactsList";

/** A client user's contacts, from all its bots. The admin reads them per bot, at `/bots/<id>/contacts`. */
export default async function ContactsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  if (scope.kind === "admin") notFound();
  const query = readQuery(params, scope.kind);

  return (
    <PanelShell signed={signed} section="contacts" path={contactsHref("/contacts", query)}>
      <ContactsList scope={scope} query={query} />
    </PanelShell>
  );
}
