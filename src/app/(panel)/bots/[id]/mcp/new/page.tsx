import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { McpServerTemplate } from "@/ui/templates/tools/McpServerTemplate";

import { requireAdmin } from "../../../../_auth/access";
import { PanelShell } from "../../../../_shell/PanelShell";
import { NEW_SERVER, serverLimits } from "../_form";
import { createServerAction } from "../actions";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.tools.mcp.editor.newTitle };
}

/** A new MCP server of a bot. Admin only: a client user asking for it gets a 404. */
export default async function NewMcpServerPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireAdmin();
  const { id } = await params;
  const [bot, locale] = await Promise.all([getBot(signed.scope, id), getLocale()]);
  if (bot === null) notFound();
  const m = dictionary(locale);
  const t = m.tools.mcp.editor;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/mcp/new`}>
      <McpServerTemplate
        title={t.newTitle}
        subtitle={fill(t.newSubtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={bot.name}
        initial={NEW_SERVER}
        limits={serverLimits()}
        texts={{ ...t.screen, headers: m.tools.editor.headers }}
        action={createServerAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
