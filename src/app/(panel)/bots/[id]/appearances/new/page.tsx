import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getBrand, getLocale } from "@/app/_chrome/chrome";
import { defaultTexts, SHARED_HOSTING_SUFFIXES } from "@/cores/appearances";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireAdmin } from "../../../../_auth/access";
import { PanelShell } from "../../../../_shell/PanelShell";
import { editorLocales } from "../_editor";
import { createAppearanceAction } from "../actions";
import { AppearanceScreen } from "../AppearanceScreen";

/** The panel accent's default (--bc-accent in tokens.css): the coat of an appearance until the admin picks one. */
const DEFAULT_COAT = "#0891b2";

export async function generateMetadata(): Promise<Metadata> {
  await requireAdmin();
  const m = dictionary(await getLocale());
  return { title: m.appearances.create.title };
}

export default async function NewAppearancePage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireAdmin();
  const { id } = await params;
  const [bot, brand, locale] = await Promise.all([getBot(signed.scope, id), getBrand(), getLocale()]);
  if (bot === null) notFound();
  const m = dictionary(locale);
  const a = m.appearances;
  // One tab per language the bot offers, the default first, each with its default texts.
  const defaults = defaultTexts();
  const texts = Object.fromEntries(bot.languages.map((language) => [language, defaults[language]]));

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/appearances/new`}>
      <AppearanceScreen
        title={a.create.title}
        subtitle={fill(a.create.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}`}
        canEditStyle
        initial={{
          name: bot.name,
          domains: [],
          coat: brand.accent ?? DEFAULT_COAT,
          theme: "visitor",
          position: "right",
          radius: "lg",
          conversationPersistence: false,
          proactive: { enabled: false, trigger: "after_delay", delaySeconds: "10" },
          texts,
          poweredBy: { mode: "inherit", name: "", url: "" },
        }}
        sharedSuffixes={SHARED_HOSTING_SUFFIXES}
        locales={editorLocales(bot.languages, m.common.visitorLanguages)}
        instanceName={brand.name}
        texts={{ ...a.editor, images: { ...a.editor.images, file: m.common.file }, back: bot.name, save: a.create.save, saving: a.create.saving }}
        tooLarge={m.errors.codes.too_large}
        refused={m.appearances.saveError}
        action={createAppearanceAction.bind(null, bot.id)}
      />
    </PanelShell>
  );
}
