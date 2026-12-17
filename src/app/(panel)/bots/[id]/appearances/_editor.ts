import { widgetDefaultsFor, type Appearance } from "@/cores/appearances";
import type { Messages } from "@/platform/i18n";
import type { AppearanceValues, PreviewLocale } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import { messagesFor } from "../../../../../../widget/src/i18n/messages";

/** The core's appearance as the editor holds it (its `visitor` theme is the core's `auto`, its `coat` the core's `accent`). */
export function editorValues(appearance: Appearance): AppearanceValues {
  return {
    name: appearance.name,
    domains: appearance.domains,
    coat: appearance.accent,
    theme: appearance.theme === "auto" ? "visitor" : appearance.theme,
    position: appearance.position,
    radius: appearance.radius,
    conversationPersistence: appearance.conversationPersistence,
    proactive: {
      enabled: appearance.proactive.enabled,
      trigger: appearance.proactive.trigger,
      delaySeconds: String(appearance.proactive.delaySeconds),
    },
    texts: appearance.texts,
    poweredBy: {
      mode: appearance.poweredBy.mode,
      name: appearance.poweredBy.name ?? "",
      url: appearance.poweredBy.url ?? "",
    },
  };
}

/**
 * The editor's languages, one tab each in the order given (the bot's, the default first): their names in the panel's
 * language, and the widget's own words in each for the preview, with the launcher label and input placeholder it uses
 * while the appearance leaves them empty.
 */
export function editorLocales(codes: readonly string[], names: Messages["common"]["visitorLanguages"]): PreviewLocale[] {
  return codes.map((code) => {
    // Picked one by one: the widget's dictionary holds functions, which cannot cross to a client component.
    const { ai, poweredBy, privacy, legal } = messagesFor(code);
    return {
      code,
      label: (names as Partial<Record<string, string>>)[code] ?? code,
      widget: { ai, poweredBy, privacy, legal, ...widgetDefaultsFor(code) },
    };
  });
}
