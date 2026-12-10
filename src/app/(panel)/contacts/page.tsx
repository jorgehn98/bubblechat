import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";

import { requireScope } from "../_auth/access";
import { type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { contactsHref, readQuery } from "./_query";
import { ContactsList } from "./ContactsList";

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  const m = dictionary(await getLocale());
  return { title: m.leads.list.title };
}

/** A client user's contacts, from all its bots. The admin reads them per bot, at `/bots/<id>/contacts`. */
export default async function ContactsPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  if (scope.kind === "admin") notFound();
  const query = readQuery(params, scope.kind);
  // Unknown and another client's bot answer the same, as on every other screen.
  if (query.bot !== undefined && (await getBot(scope, query.bot)) === null) notFound();

  return (
    <PanelShell signed={signed} section="contacts" path={contactsHref("/contacts", query)}>
      <ContactsList scope={scope} query={query} />
    </PanelShell>
  );
}
