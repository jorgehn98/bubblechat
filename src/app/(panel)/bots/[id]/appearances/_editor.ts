import type { Appearance } from "@/cores/appearances";
import type { Messages } from "@/platform/i18n";
import type { AppearanceValues } from "@/ui/templates/appearance/AppearanceEditorTemplate";

/** The core's appearance as the editor holds it (its `visitor` theme is the core's `auto`, its `coat` the core's `accent`). */
export function editorValues(appearance: Appearance): AppearanceValues {
  return {
    name: appearance.name,
    domains: appearance.domains,
    coat: appearance.accent,
    theme: appearance.theme === "auto" ? "visitor" : appearance.theme,
    position: appearance.position,
    radius: appearance.radius,
    texts: appearance.texts,
    poweredBy: {
      mode: appearance.poweredBy.mode,
      name: appearance.poweredBy.name ?? "",
      url: appearance.poweredBy.url ?? "",
    },
  };
}

/** The editor's languages with their names in the panel's language. */
export function editorLocales(codes: readonly string[], names: Messages["common"]["languages"]): Array<{ code: string; label: string }> {
  return codes.map((code) => ({ code, label: (names as Partial<Record<string, string>>)[code] ?? code }));
}
