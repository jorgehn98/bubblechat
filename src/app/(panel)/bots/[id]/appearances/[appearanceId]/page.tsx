import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { embedSnippet, getAppearance, getDefaultBranding, publicConfig, SHARED_HOSTING_SUFFIXES, type ImageKind } from "@/cores/appearances";
import { getBot } from "@/cores/bots";
import { dictionary } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../../../_auth/access";
import { PanelShell } from "../../../../_shell/PanelShell";
import { editorLocales, editorValues } from "../_editor";
import { saveAppearanceAction } from "../actions";
import { AppearanceScreen } from "../AppearanceScreen";

export async function generateMetadata({ params }: { params: Promise<{ id: string; appearanceId: string }> }): Promise<Metadata> {
  const [{ scope }, { id, appearanceId }] = await Promise.all([requireScope(), params]);
  const appearance = await getAppearance(scope, appearanceId);
  // Of another bot, it is as missing as an unknown one.
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if (appearance?.botId !== id) notFound();
  return { title: appearance.name };
}

export default async function AppearancePage({ params }: { params: Promise<{ id: string; appearanceId: string }> }) {
  const signed = await requireScope();
  const { id, appearanceId } = await params;
  const { scope } = signed;
  const [bot, appearance, locale] = await Promise.all([getBot(scope, id), getAppearance(scope, appearanceId), getLocale()]);
  // An appearance of another bot is as missing as one that does not exist.
  if (bot === null || appearance === null || appearance.botId !== bot.id) notFound();
  const m = dictionary(locale);

  // The preview's signature when the appearance inherits the instance's: the admin reads it; a
  // client user, who cannot, takes it from what the widget itself would show.
  const instanceName =
    scope.kind === "admin"
      ? (await getDefaultBranding(scope)).name
      : await publicConfig(appearance.id, "es").then((config) => (config?.poweredBy.show ? config.poweredBy.label : undefined) ?? m.app.name);

  const image = (kind: ImageKind) => {
    const version = appearance.imageVersions[kind];
    return version === null ? undefined : `/appearance-images/${appearance.id}/${kind}?v=${version}`;
  };

  return (
    <PanelShell signed={signed} section="bots" path={`/bots/${bot.id}/appearances/${appearance.id}`}>
      <AppearanceScreen
        title={appearance.name}
        subtitle={fill(m.appearances.subtitle, { bot: bot.name })}
        backHref={`/bots/${bot.id}`}
        canEditStyle={scope.kind === "admin"}
        initial={editorValues(appearance)}
        version={appearance.version}
        sharedSuffixes={SHARED_HOSTING_SUFFIXES}
        locales={editorLocales(appearance.languages, m.common.visitorLanguages)}
        instanceName={instanceName}
        snippet={embedSnippet(appearance.id)}
        tryIt={{ href: `/bots/${bot.id}/appearances/${appearance.id}/try`, label: m.appearances.try.action }}
        images={{ logo: image("logo"), avatar: image("avatar") }}
        texts={{ ...m.appearances.editor, images: { ...m.appearances.editor.images, file: m.common.file }, back: bot.name }}
        tooLarge={m.errors.codes.too_large}
        refused={m.appearances.saveError}
        action={saveAppearanceAction.bind(null, appearance.id)}
      />
    </PanelShell>
  );
}
