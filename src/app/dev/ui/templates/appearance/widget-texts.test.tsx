// Each language tab edits the launcher label and the input placeholder, hinting at the widget's default, and the
// preview shows the placeholder the visitor will read: the edited one, or the default while it is empty.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppearanceEditorTemplate } from "@/ui/templates/appearance/AppearanceEditorTemplate";
import type { AppearanceEditorTemplateProps, AppearanceValues } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { appearance } from "./_sample";

const c = copy.es;

const render = (initial: AppearanceValues, extra: Partial<AppearanceEditorTemplateProps> = {}) =>
  renderToStaticMarkup(
    <AppearanceEditorTemplate
      title={appearance.name}
      canEditStyle
      initial={initial}
      sharedSuffixes={[]}
      locales={c.locales}
      instanceName="BubbleChat"
      action={noop}
      texts={c.texts}
      {...extra}
    />,
  );

/** The `<input>` tag named `name`. */
const input = (html: string, name: string) => new RegExp(`<input[^>]*name="${name.replaceAll(".", "\\.")}"[^>]*>`).exec(html)?.[0] ?? "";
const preview = (html: string) => /<figure.*<\/figure>/s.exec(html)![0];
const withSpanish = (change: Partial<AppearanceValues["texts"][string]>): AppearanceValues => ({
  ...appearance,
  texts: { ...appearance.texts, es: { ...appearance.texts.es!, ...change } },
});

describe("AppearanceEditorTemplate launcher label and input placeholder", () => {
  it("offers both in every language tab, with the widget's default as the hint and the label and help that explain them", () => {
    const html = render(appearance);
    for (const locale of c.locales) {
      const label = input(html, `texts.${locale.code}.launcherLabel`);
      const placeholder = input(html, `texts.${locale.code}.inputPlaceholder`);
      expect(label).toContain(`placeholder="${locale.widget.launcherLabel}"`);
      expect(placeholder).toContain(`placeholder="${locale.widget.inputPlaceholder}"`);
      expect(label).toContain(`lang="${locale.code}"`);
    }
    expect(input(html, "texts.es.launcherLabel")).toContain('value="Abrir el chat de Ciclos Alameda"');
    expect(html).toContain(c.texts.copy.launcherLabel);
    expect(html).toContain(c.texts.copy.launcherLabelHelp);
    expect(html).toContain(c.texts.copy.inputPlaceholderHelp);
  });

  it("previews the edited input placeholder, and the default while it is empty or blank", () => {
    expect(preview(render(withSpanish({ inputPlaceholder: "Pregunta por una bici" })))).toContain("Pregunta por una bici");
    expect(preview(render(withSpanish({ inputPlaceholder: "   " })))).toContain("Escribe tu mensaje…");
  });
});
