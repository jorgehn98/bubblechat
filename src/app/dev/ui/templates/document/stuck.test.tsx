// A document whose job was lost offers a retry, as a failed one does; one that is only slow does not.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DocumentDetailTemplate } from "@/ui/templates/knowledge/DocumentDetailTemplate";
import type { DocumentDetail } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const c = copy.es.texts;
const processing: DocumentDetail = {
  name: "Manual.pdf",
  status: "processing",
  type: "pdf",
  size: "2 MB",
  characters: "1.000 caracteres",
  uploadedBy: "Ana",
  uploaded: "hoy",
  warnings: [],
  preview: { text: "texto", shown: "5", total: "5" },
};

const render = (document: DocumentDetail, retry: boolean) =>
  renderToStaticMarkup(<DocumentDetailTemplate document={document} scope="client" backHref="/k" retryAction={retry ? noop : undefined} deleteAction={noop} texts={c} />);

describe("DocumentDetailTemplate with a stuck document", () => {
  it("says it is stuck and offers the retry", () => {
    const html = render({ ...processing, stale: true }, true);
    expect(html).toContain(c.stuck.label);
    expect(html).toContain(c.stuck.text);
    expect(html).toContain(c.failed.retry);
  });

  it("says nothing for a document that is only being processed", () => {
    const html = render(processing, false);
    expect(html).not.toContain(c.stuck.label);
    expect(html).not.toContain(c.failed.retry);
  });
});
