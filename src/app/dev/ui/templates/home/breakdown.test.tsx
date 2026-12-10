// The client's home must not paint the admin's breakdown, whatever the page hands it.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ClientHomeTemplate } from "@/ui/templates/home/ClientHomeTemplate";

import { copy } from "./_copy";
import { homeProps } from "./_sample";

describe("ClientHomeTemplate", () => {
  for (const lang of ["es", "en"] as const) {
    it(`paints no fee, infrastructure, AI or margin label or amount (${lang})`, () => {
      const html = renderToStaticMarkup(<ClientHomeTemplate {...homeProps(lang, "default", (p) => p)} />);
      // Labels of the admin's breakdown, in both languages.
      expect(html).not.toMatch(/cuota|infraestructura|\bIA\b|margen|comisi[oó]n|\bfee\b|infrastructure|\bAI\b|margin|commission/i);
      // The canonical amounts of the breakdown (fee 100,00; infra 1,40; AI 2,11; margin 0,73) never reach the page.
      for (const amount of ["100,00", "100.00", "1,40", "1.40", "2,11", "2.11", "0,73", "0.73"]) expect(html).not.toContain(amount);
      // What the client does see.
      expect(html).toContain(copy[lang].usage.total);
      expect(html).toContain(copy[lang].usage.forecast);
    });
  }

  it("titles the page with the client, not a greeting", () => {
    const html = renderToStaticMarkup(<ClientHomeTemplate {...homeProps("es", "default", (p) => p)} />);
    // The coat comes first inside the title, then the name.
    expect(html).toMatch(/<h1[^>]*><span[^>]*><span[^>]*aria-hidden="true"><\/span>Ciclos Alameda<\/span><\/h1>/);
  });
});
