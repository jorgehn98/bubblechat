import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getClient } from "@/cores/clients";
import { listUsers } from "@/cores/access";
import { dictionary } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { Table, type Column } from "@/ui/data/Table";
import { StatusPill } from "@/ui/feedback/StatusPill";
import { PageHeader } from "@/ui/layout/PageHeader";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../_auth/access";
import { PanelShell } from "../_shell/PanelShell";
import { shownOf, userStatus, USER_TONE, type UserRow } from "../_users";

export async function generateMetadata(): Promise<Metadata> {
  const { scope } = await requireScope();
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if (scope.kind !== "client") notFound();
  return { title: dictionary(await getLocale()).account.title };
}

/**
 * A client user's account page: its client and the client's users, read only.
 * ClientDetailTemplate is the admin's screen (rename, archive, row actions), so this
 * composes its pieces instead.
 */
export default async function AccountPage() {
  const signed = await requireScope();
  if (signed.scope.kind !== "client") notFound();
  const [client, users, locale] = await Promise.all([
    getClient(signed.scope, signed.scope.clientId),
    // A client scope always lists its own client's users.
    listUsers(signed.scope, { limit: 100 }),
    getLocale(),
  ]);
  if (client === null) notFound();
  const m = dictionary(locale);
  const u = m.clients.detail.users;
  const rows: UserRow[] = users.items.map((user) => ({ id: user.id, name: user.name, email: user.email, status: userStatus(user) }));
  const columns: Array<Column<UserRow>> = [
    { key: "name", header: u.columns.name, emphasis: true, render: (row) => row.name },
    { key: "email", header: u.columns.email, render: (row) => row.email },
    {
      key: "status",
      header: u.columns.status,
      render: (row) => <StatusPill tone={USER_TONE[row.status]}>{u.status[row.status]}</StatusPill>,
    },
  ];

  return (
    <PanelShell signed={signed} section="account" path="/account">
      <PageHeader title={m.account.title} subtitle={fill(m.account.subtitle, { client: client.name })} />
      <Card title={m.account.usersTitle} aside={shownOf(locale, m.clients, users.items.length, users.total)} flush>
        <Table caption={m.account.usersTitle} captionHidden columns={columns} rows={rows} rowKey={(row) => row.id} />
      </Card>
    </PanelShell>
  );
}