// A client user edits texts and images, never identity or style: the Images card
// must stay outside every disabled fieldset, and an appearance being created
// (no id yet) has neither images nor snippet.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppearanceEditorTemplate } from "@/ui/templates/appearance/AppearanceEditorTemplate";
import type { AppearanceEditorTemplateProps } from "@/ui/templates/appearance/AppearanceEditorTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { appearance, images, snippet } from "./_sample";

const c = copy.es;

function props(extra: Partial<AppearanceEditorTemplateProps>): AppearanceEditorTemplateProps {
  return {
    title: appearance.name,
    canEditStyle: true,
    initial: appearance,
    sharedSuffixes: [],
    locales: c.locales,
    instanceName: "BubbleChat",
    action: noop,
    texts: c.texts,
    ...extra,
  };
}

/** Whether the control named `name` sits inside a disabled fieldset. */
function disabled(html: string, name: string): boolean {
  const at = html.indexOf(`name="${name}"`);
  expect(at).toBeGreaterThan(-1);
  const stack: boolean[] = [];
  for (const tag of html.slice(0, at).matchAll(/<(\/?)fieldset\b[^>]*>/g)) {
    if (tag[1] === "/") stack.pop();
    else stack.push(/\sdisabled(=|\s|>)/.test(tag[0]));
  }
  return stack.some(Boolean);
}

/** The markup of the widget preview alone. */
const preview = (extra: Partial<AppearanceEditorTemplateProps>) =>
  /<figure.*<\/figure>/s.exec(renderToStaticMarkup(<AppearanceEditorTemplate {...props(extra)} />))![0];

describe("AppearanceEditorTemplate images", () => {
  it("keeps the images editable and the style disabled for a client user", () => {
    const html = renderToStaticMarkup(<AppearanceEditorTemplate {...props({ canEditStyle: false, images, snippet })} />);
    for (const name of ["logo", "avatar", "logo.remove", "avatar.remove"]) expect(disabled(html, name)).toBe(false);
    for (const name of ["name", "radius", "poweredBy.mode"]) expect(disabled(html, name)).toBe(true);
    expect(disabled(html, "texts.es.welcome")).toBe(false);
  });

  it("offers the remove checkbox only while there is a current image", () => {
    const html = renderToStaticMarkup(<AppearanceEditorTemplate {...props({ images: { logo: images.logo } })} />);
    expect(html).toContain('name="logo.remove"');
    expect(html).not.toContain('name="avatar.remove"');
    expect(html).toContain('name="avatar"');
  });

  it("previews the widget's header and field: the visible name, the avatar before the logo, the legal links", () => {
    const both = { logo: "/logo-sample", avatar: "/avatar-sample" };
    const html = preview({ images: both });
    expect(html).toContain(`<b>${appearance.name}</b>`);
    expect(html).toContain('src="/avatar-sample"');
    expect(html).not.toContain("/logo-sample");
    expect(html).toContain("Escribe tu mensaje…");
    expect(html).toContain("Política de privacidad");
    expect(html).toContain("Aviso legal");
    expect(preview({ images: { logo: both.logo } })).toContain('src="/logo-sample"');
  });

  it("renders neither the images card nor the snippet while creating", () => {
    const html = renderToStaticMarkup(<AppearanceEditorTemplate {...props({})} />);
    expect(html).not.toContain('name="logo"');
    expect(html).not.toContain(c.texts.images.title);
    expect(html).not.toContain(c.texts.snippet.title);
  });
});
