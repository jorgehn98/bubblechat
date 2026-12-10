import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { appearancesOfBots } from "@/cores/appearances";
import { clientTotal, type ClientTotal } from "@/cores/billing";
import { listBots } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { clientMetrics, type ClientMetrics } from "@/crosscut/metrics";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { ClientHomeTemplate } from "@/ui/templates/home/ClientHomeTemplate";

import { requireScope } from "./_auth/access";
import { monthStart, utcDay } from "./_billing/format";
import { clientHomeView } from "./_billing/home";
import { homeKpis } from "./_home-kpis";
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

/** The month's figures, or null when they could not be read: only their block says so. */
async function monthMetrics(scope: Extract<Scope, { kind: "client" }>, month: string): Promise<ClientMetrics | null> {
  try {
    return await clientMetrics(scope, { clientId: scope.clientId, month });
  } catch (error) {
    console.error(`Reading the client's month figures failed: ${safeErrorCode(error)}`);
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const { scope } = await requireScope();
  // The admin's home redirects; a client's is titled with its name, as its h1.
  return { title: scope.kind === "admin" ? undefined : (await getClient(scope, scope.clientId))?.name };
}

/**
 * The admin lands on the clients. A client user gets its home: the month's figures, its usage, from
 * `billing.clientTotal` and nothing else about money, and its bots with the month's conversations.
 */
export default async function Home() {
  const signed = await requireScope();
  const { scope } = signed;
  if (scope.kind === "admin") redirect("/clients");
  const today = utcDay();
  const [client, total, bots, metrics, locale] = await Promise.all([
    getClient(scope, scope.clientId),
    monthTotal(scope),
    listBots(scope, { clientId: scope.clientId, limit: 100 }),
    monthMetrics(scope, monthStart(today)),
    getLocale(),
  ]);
  const appearances = await appearancesOfBots(scope, { botIds: bots.items.map((bot) => bot.id), perBot: 100 });
  const number = new Intl.NumberFormat(locale);
  const m = dictionary(locale);
  const view = clientHomeView({
    locale,
    m,
    // getScope only grants a client scope while its client is active, so it exists.
    name: client?.name ?? "",
    total,
    today,
    bots: bots.items.map((bot) => ({
      id: bot.id,
      name: bot.name,
      href: `/bots/${bot.id}`,
      appearances: (appearances[bot.id] ?? []).map((a) => ({ id: a.id, name: a.name, coat: a.accent })),
      // The conversations created this month with a visitor message; a bot with none has no entry in `byBot`.
      conversations: metrics === null ? null : number.format(metrics.byBot[bot.id]?.conversations ?? 0),
    })),
  });

  return (
    <PanelShell signed={signed} section="home" path="/">
      <ClientHomeTemplate {...view} kpis={homeKpis(locale, m, today, metrics)} />
    </PanelShell>
  );
}
