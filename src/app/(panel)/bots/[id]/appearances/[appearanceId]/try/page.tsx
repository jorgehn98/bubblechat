import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getAppearance } from "@/cores/appearances";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import { TryWidgetTemplate } from "@/ui/templates/appearance/TryWidgetTemplate";

import { requireScope } from "../../../../../_auth/access";
import { PanelShell } from "../../../../../_shell/PanelShell";

export async function generateMetadata({ params }: { params: Promise<{ id: string; appearanceId: string }> }): Promise<Metadata> {
  const [{ scope }, { id, appearanceId }] = await Promise.all([requireScope(), params]);
  const appearance = await getAppearance(scope, appearanceId);
  // Of another bot, it is as missing as an unknown one; a 404 must say so here too (see the editor's page).
  if (appearance?.botId !== id) notFound();
  const m = dictionary(await getLocale());
  return { title: `${m.appearances.try.action} · ${appearance.name}` };
}

/**
 * The «Probar» view: the real widget of one appearance, for whoever may open that appearance in the panel. What
 * it sends is authorized by the panel session, never by the panel's origin alone (decision 0019).
 */
export default async function TryAppearancePage({ params }: { params: Promise<{ id: string; appearanceId: string }> }) {
  const signed = await requireScope();
  const { id, appearanceId } = await params;
  const { scope } = signed;
  const [bot, appearance, locale] = await Promise.all([getBot(scope, id), getAppearance(scope, appearanceId), getLocale()]);
  if (bot === null || appearance === null || appearance.botId !== bot.id) notFound();
  const t = dictionary(locale).appearances.try;
  const editorHref = `/bots/${bot.id}/appearances/${appearance.id}`;

  return (
    <PanelShell signed={signed} section="bots" path={`${editorHref}/try`}>
      <TryWidgetTemplate
        appearanceId={appearance.id}
        title={appearance.name}
        subtitle={fill(t.subtitle, { bot: bot.name })}
        backHref={editorHref}
        texts={{ back: appearance.name, title: t.title, intro: t.intro, notes: t.notes }}
      />
    </PanelShell>
  );
}