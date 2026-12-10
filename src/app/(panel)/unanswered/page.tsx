import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { unansweredQuestions, type UnansweredQuestion } from "@/cores/analytics";
import { getBot, listBots, type Bot } from "@/cores/bots";
import { safeErrorCode } from "@/platform/db";
import { isUuid, type Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { Card } from "@/ui/data/Card";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { PageHeader } from "@/ui/layout/PageHeader";
import { UnansweredTemplate } from "@/ui/templates/unanswered/UnansweredTemplate";

import { requireScope } from "../_auth/access";
import { pickMonth, utcDay } from "../_billing/format";
import { readStatus } from "../conversations/_analysis";
import { first, type SearchParams } from "../_params";
import { PanelShell } from "../_shell/PanelShell";
import { monthRange, QUESTIONS_LIMIT, unansweredHref, unansweredProps } from "./_view";

/** The most bots a client's picker lists. */
const BOTS = 100;

/** The bot's questions of the month; null when they could not be read, which the card says with a retry. */
async function monthQuestions(scope: Scope, botId: string, month: string): Promise<UnansweredQuestion[] | null> {
  try {
    return await unansweredQuestions(scope, { botId, ...monthRange(month), limit: QUESTIONS_LIMIT });
  } catch (error) {
    console.error(`Reading a bot's unanswered questions failed: ${safeErrorCode(error)}`);
    return null;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  await requireScope();
  const m = dictionary(await getLocale());
  return { title: m.unanswered.title };
}

export default async function UnansweredPage({ searchParams }: { searchParams: SearchParams }) {
  const signed = await requireScope();
  const params = await searchParams;
  const { scope } = signed;
  const admin = scope.kind === "admin";
  const requested = first(params.bot);
  const locale = await getLocale();
  const m = dictionary(locale);

  // The admin arrives from a bot's summary, so it always names the bot; a client user picks among its own.
  const bots = admin ? [] : (await listBots(scope, { limit: BOTS })).items;
  let bot: Bot | null;
  if (requested === undefined) {
    if (admin) redirect("/bots");
    bot = bots[0] ?? null;
  } else {
    // A malformed, unknown or another client's id is null, all the same.
    bot = isUuid(requested) ? await getBot(scope, requested) : null;
    if (bot === null) notFound();
  }

  const section = admin ? "bots" : "unanswered";
  if (bot === null) {
    return (
      <PanelShell signed={signed} section={section} path="/unanswered">
        <PageHeader title={m.unanswered.title} />
        <Card title={m.unanswered.texts.listTitle}>
          <EmptyState>{m.unanswered.noBots}</EmptyState>
        </Card>
      </PanelShell>
    );
  }

  const today = utcDay();
  const requestedMonth = first(params.month);
  // Only the picker's months: anything else in `?month=` is the current one.
  const { month, value } = pickMonth(locale, requestedMonth, today);
  const [questions, status] = await Promise.all([monthQuestions(scope, bot.id, month), readStatus(scope)]);
  const options = bots.map((b) => ({ value: b.id, label: b.name }));
  // A client with more bots than the first page still sees the one it is on.
  if (!options.some((o) => o.value === bot.id)) options.unshift({ value: bot.id, label: bot.name });

  return (
    <PanelShell signed={signed} section={section} path={unansweredHref(bot.id, value)}>
      <UnansweredTemplate {...unansweredProps({ locale, m, admin, bot, options, requestedMonth, today, questions, status })} />
    </PanelShell>
  );
}
