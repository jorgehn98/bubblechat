// The month's unanswered questions: the model's wording is text, each row offers "Añadir al conocimiento" with
// the question already written for a person to answer, and the settings link when analytics is off is the admin's.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { UnansweredTemplate } from "@/ui/templates/unanswered/UnansweredTemplate";
import type { UnansweredTemplateProps, UnansweredView } from "@/ui/templates/unanswered/UnansweredTemplate";

import { copy } from "./_copy";
import { rows } from "./_sample";

const c = copy.es;

const props = (view: UnansweredView, admin = false): UnansweredTemplateProps => ({
  title: c.title,
  month: { value: "2026-12", options: [{ value: "2026-12", label: "Diciembre de 2026" }], action: "/unanswered" },
  view,
  admin,
  texts: c.texts,
});

const render = (view: UnansweredView, admin = false) => renderToStaticMarkup(<UnansweredTemplate {...props(view, admin)} />);

describe("UnansweredTemplate", () => {
  it("lists each question with how many conversations asked it and the way to add it to the knowledge", () => {
    const html = render({ state: "ready", rows: rows("es", { conversation: "/transcript", add: "/knowledge?add=1" }) });
    expect(html).toContain("¿Hacéis envíos a Canarias?");
    expect(html).toContain('href="/knowledge?add=1"');
    expect(html).toContain('href="/transcript"');
    expect(html).toContain(c.texts.add);
    // One "add" per question: five rows.
    expect(html.match(/href="\/knowledge\?add=1"/g)).toHaveLength(5);
  });

  it("renders a question as text, not markup", () => {
    const [row] = rows("es", { conversation: "/t", add: "/a" });
    const html = render({ state: "ready", rows: [{ ...row!, question: "<img src=x onerror=alert(1)> [enlace](https://example.com)" }] });
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; [enlace](https://example.com)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="https://example.com"');
  });

  it("keeps the last good list under the error, and names it only then", () => {
    const last: Extract<UnansweredView, { state: "ready" }> = { state: "ready", rows: rows("es", { conversation: "/t", add: "/a" }) };
    const withLast = render({ state: "error", retryHref: "/retry", last });
    expect(withLast).toContain(c.texts.errorLast);
    expect(withLast).toContain("¿Hacéis envíos a Canarias?");
    expect(withLast).toContain(c.texts.note);

    const bare = render({ state: "error", retryHref: "/retry" });
    expect(bare).toContain(c.texts.error);
    expect(bare).not.toContain(c.texts.errorLast);
    expect(bare).not.toContain(c.texts.note);
  });

  it("filters bot and month in one form with one button", () => {
    const bots = { label: "Bot", name: "bot", value: "faro", options: [{ value: "faro", label: "Faro" }, { value: "otro", label: "Otro" }] };
    const html = renderToStaticMarkup(<UnansweredTemplate {...props({ state: "ready", rows: [] })} bots={bots} />);
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html.match(/type="submit"/g)).toHaveLength(1);
    expect(html).toContain('name="bot"');
    expect(html).toContain('name="month"');
  });

  it("says when questions will appear while there are none", () => {
    expect(render({ state: "ready", rows: [] })).toContain(c.texts.empty);
  });

  it("gives the admin the link to the analytics settings when it is off, and a client user the sentence", () => {
    const off: UnansweredView = { state: "off", settingsHref: "/settings" };
    expect(render(off, true)).toContain('href="/settings"');
    const client = render(off, false);
    expect(client).toContain(c.texts.off);
    expect(client).not.toContain('href="/settings"');
  });
});
