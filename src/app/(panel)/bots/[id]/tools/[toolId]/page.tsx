import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getHttpTool } from "@/cores/tools";
import { NotFoundError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../../../_auth/access";
import { first, type SearchParams } from "../../../../_params";
import { PanelShell } from "../../../../_shell/PanelShell";
import { editorLimits, exampleInput, valuesOf } from "../_form";
import { deleteToolAction, saveToolAction, testToolAction } from "../actions";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";

export async function generateMetadata({ params }: { params: Promise<{ id: string; toolId: string }> }): Promise<Metadata> {
  const [{ scope }, { id, toolId }] = await Promise.all([requireAdmin(), params]);
  const tool = await getHttpTool(scope, toolId).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if (tool?.botId !== id) notFound();
  return { title: tool.name };
}

/** The editor of a bot's webhook, with its test. Admin only: a client user, and a tool of another bot, get a 404. */
export default async function ToolPage({ params, searchParams }: { params: Promise<{ id: string; toolId: string }>; searchParams: SearchParams }) {
  const signed = await requireAdmin();
  const [{ id, toolId }, query] = await Promise.all([params, searchParams]);
  const { scope } = signed;
  const [bot, locale] = await Promise.all([getBot(scope, id), getLocale()]);
  if (bot === null) notFound();
  const tool = await getHttpTool(scope, toolId).catch((error: unknown) => {
    if (error instanceof NotFoundError) return null;
    throw error;
  });
  if (tool === null || tool.botId !== bot.id) notFound();
  const t = dictionary(locale).tools.editor;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/tools/${tool.id}`}>
      <WebhookEditorTemplate
        title={tool.name}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={bot.name}
        initial={valuesOf(tool)}
        notice={first(query.created) === "1" ? { tone: "success", text: t.created } : undefined}
        limits={editorLimits()}
        texts={t}
        action={saveToolAction.bind(null, bot.id, tool.id)}
        saved={{
          name: tool.name,
          exampleInput: exampleInput(tool.inputSchema),
          testAction: testToolAction.bind(null, bot.id, tool.id),
          deleteAction: deleteToolAction.bind(null, bot.id, tool.id),
        }}
      />
    </PanelShell>
  );
}
