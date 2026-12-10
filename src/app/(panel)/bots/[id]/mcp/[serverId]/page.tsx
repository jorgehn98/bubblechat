import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getMcpServer, TOOL_LIMITS } from "@/cores/tools";
import { NotFoundError } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { McpServerTemplate } from "@/ui/templates/tools/McpServerTemplate";

import { requireAdmin } from "../../../../_auth/access";
import { first, type SearchParams } from "../../../../_params";
import { PanelShell } from "../../../../_shell/PanelShell";
import { connectionOf, isRefreshCode, isToolProblem, listedCounts, mcpCodeText, removedNames, serverLimits, toolRows, valuesOf } from "../_form";
import { deleteServerAction, refreshServerAction, saveServerAction, testToolAction, toolOptionsAction } from "../actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string; serverId: string }> }): Promise<Metadata> {
  const [{ scope }, { id, serverId }] = await Promise.all([requireAdmin(), params]);
  const server = await getMcpServer(scope, serverId).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if (server?.botId !== id) notFound();
  return { title: server.prefix };
}

/** The screen of a bot's MCP server, with its tools and test. Admin only: a client user, and a server of another bot, get a 404. */
export default async function McpServerPage({ params, searchParams }: { params: Promise<{ id: string; serverId: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id, serverId }, query] = await Promise.all([params, searchParams]);
  const { scope } = signed;
  const [bot, locale] = await Promise.all([getBot(scope, id), getLocale()]);
  if (bot === null) notFound();
  const server = await getMcpServer(scope, serverId).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  if (server === null || server.botId !== bot.id) notFound();
  const m = dictionary(locale);
  const t = m.tools.mcp.editor;
  // What the query may say is a whitelist of words and codes, whole numbers, or names as text: never markup, never a code path.
  const problem = first(query.problem);
  const refreshCode = first(query.refresh);
  const done = first(query.done);
  const counts = done === "listed" ? listedCounts(first(query.counts)) : null;
  const removed = removedNames(query.removed);
  const notice = first(query.created) === "1" ? ({ tone: "success", text: t.created } as const) : undefined;
  // The result of listing the tools is said by the button that did it, and the one of saving a tool over the table.
  const connectionNotice = isRefreshCode(m, refreshCode)
    ? ({ tone: "danger", text: fill(t.refreshFailed, { code: refreshCode, error: mcpCodeText(refreshCode, m) }) } as const)
    : counts !== null
      ? ({
          tone: "success",
          text: fill(plural(locale, t.done.listed, counts.total), {
            added: plural(locale, t.done.added, counts.added),
            changed: plural(locale, t.done.changed, counts.changed),
            removed: plural(locale, t.done.removed, counts.removed),
          }),
        } as const)
      : undefined;
  const toolsNotice = isToolProblem(m, problem)
    ? ({ tone: "danger", text: fill(t.problems[problem], { max: String(TOOL_LIMITS.maxActive) }) } as const)
    : done === "saved"
      ? ({ tone: "success", text: t.done.saved } as const)
      : undefined;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/mcp/${server.id}`}>
      <McpServerTemplate
        title={server.prefix}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={bot.name}
        initial={valuesOf(server)}
        savedUrl={server.url}
        notice={notice}
        connectionNotice={connectionNotice}
        toolsNotice={toolsNotice}
        limits={serverLimits()}
        texts={{ ...t.screen, headers: m.tools.editor.headers }}
        action={saveServerAction.bind(null, bot.id, server.id)}
        saved={{
          name: server.prefix,
          connection: connectionOf(m, locale, server),
          tools: toolRows(m, server.tools),
          removed,
          removedMore: counts === null ? 0 : Math.max(0, counts.removed - removed.length),
          refreshAction: refreshServerAction.bind(null, bot.id, server.id),
          optionsAction: toolOptionsAction.bind(null, bot.id, server.id),
          testAction: testToolAction.bind(null, bot.id, server.id),
          deleteAction: deleteServerAction.bind(null, bot.id, server.id),
        }}
      />
    </PanelShell>
  );
}
