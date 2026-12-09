import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getMcpServer } from "@/cores/tools";
import { NotFoundError } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../../../_auth/access";
import { first, type SearchParams } from "../../../../_params";
import { PanelShell } from "../../../../_shell/PanelShell";
import { connectionOf, serverLimits, toolViews, valuesOf } from "../_form";
import { deleteServerAction, refreshServerAction, saveServerAction, testToolAction, toolOptionsAction } from "../actions";
import { McpServerScreen } from "../McpServerScreen";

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
  const changed = server.tools.filter((tool) => tool.previous !== undefined).length;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/mcp/${server.id}`}>
      <McpServerScreen
        title={server.prefix}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={bot.name}
        initial={valuesOf(server)}
        savedUrl={server.url}
        notice={first(query.created) === "1" ? { tone: "success", text: t.created } : undefined}
        limits={serverLimits()}
        texts={t}
        headerTexts={m.tools.editor.headers}
        action={saveServerAction.bind(null, bot.id, server.id)}
        saved={{
          name: server.prefix,
          connection: connectionOf(m, locale, server),
          tools: toolViews(server.tools),
          changedNotice: changed > 0 ? plural(locale, t.tools.changedAlert, changed) : undefined,
          refreshAction: refreshServerAction.bind(null, bot.id, server.id),
          optionsAction: toolOptionsAction.bind(null, bot.id, server.id),
          testAction: testToolAction.bind(null, bot.id, server.id),
          deleteAction: deleteServerAction.bind(null, bot.id, server.id),
        }}
      />
    </PanelShell>
  );
}
