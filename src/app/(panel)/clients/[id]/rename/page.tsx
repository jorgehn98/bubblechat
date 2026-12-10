import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getClient } from "@/cores/clients";
import { dictionary } from "@/platform/i18n";

import { requireAdmin } from "../../../_auth/access";
import { PanelShell } from "../../../_shell/PanelShell";
import { renameClientAction } from "../../actions";
import { ClientFormScreen } from "../../ClientFormScreen";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.clients.rename.title };
}

export default async function RenameClientPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireAdmin();
  const { id } = await params;
  const path = `/clients/${encodeURIComponent(id)}/rename`;
  const client = await getClient(signed.scope, id);
  if (client === null) notFound();
  const c = dictionary(await getLocale()).clients;
  return (
    <PanelShell signed={signed} section="clients" path={path}>
      <ClientFormScreen
        texts={{ ...c.form, ...c.rename, after: [c.rename.after.name, c.rename.after.unique] }}
        action={renameClientAction.bind(null, client.id)}
        cancelHref={`/clients/${client.id}`}
        values={{ name: client.name }}
      />
    </PanelShell>
  );
}