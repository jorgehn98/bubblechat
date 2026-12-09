import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { listUsers } from "@/cores/access";
import { listAppearances } from "@/cores/appearances";
import { listBots } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { clientAccount } from "@/cores/models";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../_auth/access";
import { first, type SearchParams } from "../../_params";
import { PanelShell } from "../../_shell/PanelShell";
import { shownOf, userStatus } from "../../_users";
import { accountView } from "./_openrouter";
import { clientAction } from "./actions";
import { ClientDetailScreen } from "./ClientDetailScreen";

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const requested = first(query.tab);
  const section = requested === "bots" || requested === "openrouter" ? requested : "users";
  const base = `/clients/${encodeURIComponent(id)}`;
  const path = section === "users" ? base : `${base}?tab=${section}`;
  // A malformed or unknown id is null, like one the scope cannot see.
  const client = await getClient(signed.scope, id);
  if (client === null) notFound();
  const [users, bots, account, locale] = await Promise.all([
    listUsers(signed.scope, { clientId: client.id, limit: 100 }),
    listBots(signed.scope, { clientId: client.id, limit: 100 }),
    clientAccount(signed.scope, client.id),
    getLocale(),
  ]);
  const coats = await Promise.all(
    bots.items.map((bot) =>
      listAppearances(signed.scope, { botId: bot.id, limit: 100 }).then((page) => page.items.map((a) => ({ id: a.id, name: a.name, coat: a.accent }))),
    ),
  );
  const m = dictionary(locale);
  const c = m.clients;
  const usersCount = plural(locale, c.users, users.total);

  return (
    <PanelShell signed={signed} section="clients" path={path}>
      <ClientDetailScreen
        texts={c.detail}
        intros={{ created: c.created, reset: c.reset }}
        client={{
          name: client.name,
          coat: "",
          status: client.status,
          subtitle: fill(c.subtitleDetail, {
            date: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(client.createdAt),
            users: usersCount,
          }),
        }}
        section={section}
        tabs={{ users: base, bots: `${base}?tab=bots`, openrouter: `${base}?tab=openrouter` }}
        openrouter={accountView(m, account)}
        meta={{ users: shownOf(locale, c, users.items.length, users.total), bots: plural(locale, c.bots, bots.total) }}
        renameHref={`${base}/rename`}
        users={users.items.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          status: userStatus(user),
          // access does not record sign-ins yet: the cell shows the missing-value dash.
          lastAccess: null,
        }))}
        bots={bots.items.map((bot, i) => ({
          id: bot.id,
          name: bot.name,
          href: `/bots/${bot.id}`,
          status: bot.status,
          appearances: coats[i] ?? [],
        }))}
        action={clientAction.bind(null, client.id)}
      />
    </PanelShell>
  );
}