// The proactive bubble card and its per-language message: admin config, client read-only card and editable text.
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

const input = (html: string, name: string) => new RegExp(`<input[^>]*name="${name.replaceAll(".", "\\.")}"[^>]*>`).exec(html)?.[0] ?? "";

describe("AppearanceEditorTemplate proactive bubble", () => {
  it("offers the switch, the two triggers and the delay field with labels and help in the panel language", () => {
    const html = render({
      ...appearance,
      proactive: { enabled: true, trigger: "idle", delaySeconds: "15" },
    });
    const enabled = input(html, "proactive.enabled");
    expect(enabled).toContain('type="checkbox"');
    expect(enabled).toContain("checked");
    const triggers = [...html.matchAll(/<input[^>]*name="proactive\.trigger"[^>]*>/g)].map((match) => match[0]);
    expect(triggers).toHaveLength(2);
    expect(triggers.find((tag) => tag.includes('value="idle"'))).toContain("checked");
    expect(triggers.find((tag) => tag.includes('value="after_delay"'))).not.toContain("checked");
    const delay = input(html, "proactive.delaySeconds");
    expect(delay).toContain('type="number"');
    expect(delay).toContain('min="0"');
    expect(delay).toContain('max="300"');
    expect(delay).toContain('value="15"');
    expect(html).toContain(c.texts.proactive.title);
    expect(html).toContain(c.texts.proactive.enabledHelp);
    expect(html).toContain(c.texts.proactive.triggers.after_delay);
    expect(html).toContain(c.texts.proactive.triggers.idle);
    expect(html).toContain(c.texts.proactive.triggerHelp);
    expect(html).toContain(c.texts.proactive.delayHelp);
  });

  it("keeps the proactive card disabled for a client user while the per-language message stays editable", () => {
    const html = render(appearance, { canEditStyle: false });
    expect(html).toMatch(/<fieldset disabled[^>]*>.*name="proactive\.enabled"/s);
    for (const locale of c.locales) {
      const message = input(html, `texts.${locale.code}.proactiveMessage`);
      expect(message).toContain(`lang="${locale.code}"`);
      expect(message).toContain(`placeholder="${locale.widget.proactiveMessage}"`);
      expect(message).not.toContain("disabled");
    }
    expect(html).toContain(c.texts.copy.proactiveMessage);
    expect(html).toContain(c.texts.copy.proactiveMessageHelp);
  });

  it("shows the trigger error next to its radio group and the delay error next to its field", () => {
    const triggerError = "Elige uno de los dos momentos de aparición.";
    const delayError = "Escribe un número entero de segundos entre 0 y 300.";
    const html = render(appearance, {
      errors: { "proactive.trigger": triggerError, "proactive.delaySeconds": delayError },
    });
    expect(html).toContain(triggerError);
    expect(html).toContain(delayError);
    const describedBy = /<fieldset[^>]*aria-describedby="([^"]+)"[^>]*>/.exec(html)?.[1];
    expect(describedBy).toBeTruthy();
    expect(html).toMatch(new RegExp(`<p id="${describedBy}"[^>]*>.*?${triggerError}`, "s"));
    expect(html).toMatch(/<fieldset[^>]*aria-invalid="true"[^>]*>.*?name="proactive\.trigger"/s);
    const delay = input(html, "proactive.delaySeconds");
    expect(delay).toContain('aria-invalid="true"');
    expect(delay).toMatch(new RegExp(`aria-describedby="[^"]+"`));
  });

  it("shows the edited proactive message in the language field", () => {
    const html = render({
      ...appearance,
      texts: { ...appearance.texts, es: { ...appearance.texts.es!, proactiveMessage: "¿Te ayudo?" } },
    });
    expect(input(html, "texts.es.proactiveMessage")).toContain('value="¿Te ayudo?"');
  });
});
