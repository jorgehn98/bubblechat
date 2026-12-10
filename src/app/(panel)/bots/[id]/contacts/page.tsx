import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../../_auth/access";
import { type SearchParams } from "../../../_params";
import { PanelShell } from "../../../_shell/PanelShell";
import { contactsHref, readQuery } from "../../../contacts/_query";
import { ContactsList } from "../../../contacts/ContactsList";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.leads.list.title };
}

/** One bot's contacts, for the admin. A client user reads its own at `/contacts` and gets a 404 here. */
export default async function BotContactsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id }, raw] = await Promise.all([params, searchParams]);
  const bot = await getBot(signed.scope, id);
  if (bot === null) notFound();
  const query = readQuery(raw, "admin");

  return (
    <PanelShell signed={signed} section="bots" path={contactsHref(`/bots/${bot.id}/contacts`, { ...query, bot: undefined })}>
      <ContactsList scope={signed.scope} bot={bot} query={query} />
    </PanelShell>
  );
}
