import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../../../_auth/access";
import { PanelShell } from "../../../../_shell/PanelShell";
import { editorLimits, NEW_TOOL } from "../_form";
import { createToolAction } from "../actions";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.tools.editor.newTitle };
}

/** A new webhook of a bot. Admin only: a client user asking for it gets a 404. */
export default async function NewToolPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireAdmin();
  const { id } = await params;
  const [bot, locale] = await Promise.all([getBot(signed.scope, id), getLocale()]);
  if (bot === null) notFound();
  const t = dictionary(locale).tools.editor;

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/tools/new`}>
      <WebhookEditorTemplate
        title={t.newTitle}
        subtitle={fill(t.newSubtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}?tab=agent`}
        backLabel={bot.name}
        initial={NEW_TOOL}
        limits={editorLimits()}
        texts={t}
        action={createToolAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
