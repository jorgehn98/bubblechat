// The header shows a few coats and counts the rest: with many it must not grow without bound. It carries
// only the swatches: names and domains are in the Appearances card, and not repeated beside the title.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BotDetailTemplate } from "@/ui/templates/bot/BotDetailTemplate";

import { copy } from "./_copy";
import { manyAppearances } from "./_sample";

const render = (count: number) =>
  renderToStaticMarkup(
    <BotDetailTemplate
      bot={{ name: "Faro", status: "active", subtitle: "Ciclos Alameda" }}
      appearances={manyAppearances.slice(0, count).map((a) => ({ ...a, conversations30d: null }))}
      kpis={[]}
      recent={[]}
      tab="summary"
      links={{ summary: "/s", agent: "/a", appearances: "/p", conversations: "/c" }}
      canEditAgent={false}
      texts={copy.es.texts}
    />,
  );

/** The items of the header list (the first `ul`), by their text. */
function headerItems(html: string): string[] {
  const list = /<ul[^>]*aria-label="Apariencias del bot"[^>]*>([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? "";
  return [...list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => (m[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

describe("BotDetailTemplate header coats", () => {
  it("shows three, then +N with the names of the others for assistive tech", () => {
    const items = headerItems(render(6));
    expect(items).toHaveLength(4);
    expect(items[3]).toBe("+3 Ciclos Alameda Tienda, Ciclos Alameda Taller, Ciclos Alameda Blog");
    expect(items[0]).toBe("Ciclos Alameda");
  });

  it("shows all of them, and no +N, up to three", () => {
    const items = headerItems(render(3));
    expect(items).toHaveLength(3);
    expect(items.join(" ")).not.toContain("+");
  });
});
