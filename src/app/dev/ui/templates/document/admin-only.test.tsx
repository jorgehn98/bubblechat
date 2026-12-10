// The embedding model and the raw error code are admin meta: a client user's
// markup never carries them, even when the caller passes them by mistake. The
// template decides by `scope`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DocumentDetailTemplate } from "@/ui/templates/knowledge/DocumentDetailTemplate";
import type { DocumentDetailTemplateProps } from "@/ui/templates/knowledge/DocumentDetailTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { doc } from "./_sample";

const c = copy.es;

const CODE = "models.call_failed";

function props(scope: "admin" | "client", status: "ready" | "failed" = "ready"): DocumentDetailTemplateProps {
  return {
    document: {
      name: doc.name,
      status,
      type: "pdf",
      size: "2,3 MB · 36 páginas",
      characters: "61.204 caracteres",
      chunks: "48 trozos",
      uploadedBy: doc.uploadedBy,
      uploaded: "hoy a las 10:42",
      embedding: doc.embedding,
      warnings: [],
      errorCode: status === "failed" ? CODE : undefined,
      preview: { text: "Texto de muestra", shown: "16", total: "16" },
    },
    scope,
    backHref: "/k",
    deleteAction: noop,
    texts: c.texts,
  };
}

describe("DocumentDetailTemplate admin meta", () => {
  it("shows the embedding model to the admin", () => {
    const html = renderToStaticMarkup(<DocumentDetailTemplate {...props("admin")} />);
    expect(html).toContain(doc.embedding);
  });

  it("never shows the embedding model to a client user, even when passed", () => {
    const html = renderToStaticMarkup(<DocumentDetailTemplate {...props("client")} />);
    expect(html).toContain(doc.name);
    expect(html).not.toContain(doc.embedding);
    expect(html).not.toContain("qwen/");
  });

  it("shows the admin the raw error code of a failed document", () => {
    const html = renderToStaticMarkup(<DocumentDetailTemplate {...props("admin", "failed")} />);
    expect(html).toContain(CODE);
  });

  it("explains a failed document to a client user without the raw error code", () => {
    const html = renderToStaticMarkup(<DocumentDetailTemplate {...props("client", "failed")} />);
    expect(html).toContain(c.texts.failed.codes[CODE]!);
    expect(html).not.toContain(CODE);
  });
});