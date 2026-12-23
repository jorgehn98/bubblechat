import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot, listAgentVersions } from "@/cores/bots";
import { InvalidCursorError } from "@/platform/db";
import { InvalidInputError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { AgentVersionsListTemplate } from "@/ui/templates/bot/AgentVersionsListTemplate";

import { requireAdmin } from "../../../_auth/access";
import { dateTimeFormat } from "../../../_dates";
import { first, type SearchParams } from "../../../_params";
import { PanelShell } from "../../../_shell/PanelShell";
import { actorLabel, actorNames, fieldLabel, originLabel } from "./_labels";

const PAGE_SIZE = 25;

/**
 * One page of versions. A cursor that does not decode (edited or garbage) or leaves no rows starts again from the
 * first page, as the activity log does, instead of breaking the screen.
 */
async function pageOf(scope: Parameters<typeof listAgentVersions>[0], botId: string, cursor: string | undefined) {
  const read = (next: string | undefined) => listAgentVersions(scope, { botId, cursor: next, limit: PAGE_SIZE });
  try {
    const page = await read(cursor);
    if (page.items.length === 0 && cursor !== undefined) return { page: await read(undefined), cursor: undefined };
    return { page, cursor };
  } catch (error) {
    if (!(error instanceof InvalidCursorError) && !(error instanceof InvalidInputError)) throw error;
    return { page: await read(undefined), cursor: undefined };
  }
}

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.bots.versions.title };
}

/** The agent configuration versions of a bot. Admin only: a client user gets a 404. */
export default async function BotVersionsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id }, query, locale] = await Promise.all([params, searchParams, getLocale()]);
  const { scope } = signed;
  const bot = await getBot(scope, id);
  if (bot === null) notFound();
  const m = dictionary(locale);
  const t = m.bots.versions;
  const requestedCursor = first(query.cursor);
  const { page, cursor } = await pageOf(scope, bot.id, requestedCursor === "" ? undefined : requestedCursor);
  const names = await actorNames(
    scope,
    page.items.map((item) => item.actor),
  );
  const time = dateTimeFormat(locale);
  const rows = page.items.map((item) => ({
    id: item.id,
    time: time.format(item.createdAt),
    dateTime: item.createdAt.toISOString(),
    actor: actorLabel(item.actor, names, m),
    origin: originLabel(m, item.origin),
    changed: item.changedFields.map((field) => fieldLabel(m, field)),
    matchesCurrent: item.matchesCurrent,
    href: `/bots/${bot.id}/versions/${item.id}`,
  }));

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/versions`}>
      <AgentVersionsListTemplate
        title={t.title}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={t.backToAgent}
        rows={rows}
        previousHref={
          page.nextCursor === null ? undefined : `/bots/${bot.id}/versions?cursor=${encodeURIComponent(page.nextCursor)}`
        }
        firstHref={cursor === undefined ? undefined : `/bots/${bot.id}/versions`}
        texts={t.list}
      />
    </PanelShell>
  );
}
