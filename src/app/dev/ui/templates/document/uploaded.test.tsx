// Without the uploader's name the subtitle says only when the document was added, not who.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DocumentDetailTemplate } from "@/ui/templates/knowledge/DocumentDetailTemplate";
import type { DocumentDetail } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const base: DocumentDetail = {
  name: "Manual.pdf",
  status: "ready",
  type: "pdf",
  size: "2 MB",
  characters: "1.000 caracteres",
  uploaded: "9 de diciembre de 2026 a las 10:51",
  warnings: [],
  preview: { text: "texto", shown: "5", total: "5" },
};

const render = (document: DocumentDetail, lang: "es" | "en") =>
  renderToStaticMarkup(<DocumentDetailTemplate document={document} scope="client" backHref="/k" deleteAction={noop} texts={copy[lang].texts} />);

describe("DocumentDetailTemplate subtitle", () => {
  it("names the uploader when it is known", () => {
    expect(render({ ...base, uploadedBy: "Ana" }, "es")).toContain("Subido por Ana, 9 de diciembre de 2026 a las 10:51");
  });

  it("says only when it was added when the name is not known, in both languages", () => {
    const es = render(base, "es");
    expect(es).toContain("Subido el 9 de diciembre de 2026 a las 10:51");
    expect(es).not.toContain("Subido por");
    const en = render({ ...base, uploaded: "December 9, 2026 at 10:51 AM" }, "en");
    expect(en).toContain("Uploaded on December 9, 2026 at 10:51 AM");
    expect(en).not.toContain("Uploaded by");
  });
});
