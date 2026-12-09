import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { appearancesOfBots } from "@/cores/appearances";
import { clientTotal, type ClientTotal } from "@/cores/billing";
import { listBots } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { ClientHomeTemplate } from "@/ui/templates/home/ClientHomeTemplate";

import { activityOf, countedConversations } from "./_activity";
import { requireScope } from "./_auth/access";
import { monthStart, utcDay } from "./_billing/format";
import { clientHomeView } from "./_billing/home";
import { PanelShell } from "./_shell/PanelShell";

/** The month's total, or null when it could not be read: the card says so and the rest of the page stays. */
async function monthTotal(scope: Extract<Scope, { kind: "client" }>): Promise<ClientTotal | null> {
  try {
    return await clientTotal(scope, { clientId: scope.clientId });
  } catch (error) {
    console.error(`Reading the client's month total failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/**
 * The admin lands on the clients. A client user gets its home: the month's usage, from `billing.clientTotal` and
 * nothing else about money, and its bots with the month's conversations.
 */
export default async function Home() {
  const signed = await requireScope();
  const { scope } = signed;
  if (scope.kind === "admin") redirect("/clients");
  const today = utcDay();
  const [client, total, bots, conversations, locale] = await Promise.all([
    getClient(scope, scope.clientId),
    monthTotal(scope),
    listBots(scope, { clientId: scope.clientId, limit: 100 }),
    countedConversations(scope, { by: "bot", since: new Date(`${monthStart(today)}T00:00:00Z`) }),
    getLocale(),
  ]);
  const appearances = await appearancesOfBots(scope, { botIds: bots.items.map((bot) => bot.id), perBot: 100 });
  const number = new Intl.NumberFormat(locale);
  const view = clientHomeView({
    locale,
    m: dictionary(locale),
    // getScope only grants a client scope while its client is active, so it exists.
    name: client?.name ?? "",
    total,
    today,
    bots: bots.items.map((bot) => {
      const found = activityOf(conversations, bot.id);
      return {
        id: bot.id,
        name: bot.name,
        href: `/bots/${bot.id}`,
        appearances: (appearances[bot.id] ?? []).map((a) => ({ id: a.id, name: a.name, coat: a.accent })),
        conversations: found === null ? null : number.format(found),
      };
    }),
  });

  return (
    <PanelShell signed={signed} section="home" path="/">
      <ClientHomeTemplate {...view} />
    </PanelShell>
  );
}
