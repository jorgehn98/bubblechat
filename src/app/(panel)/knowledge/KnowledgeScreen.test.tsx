import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary, plural } from "@/platform/i18n";

import { KnowledgeScreen } from "./KnowledgeScreen";

const k = dictionary("es").knowledge;
const BOT = "0b6a1f0e-7c1e-4f0e-9d53-2d6f6f1d0a11";
const action = async () => {};

function page(options: { admin: boolean; error?: { mode: "file"; code: "no_text" }; outdated?: boolean }) {
  return renderToStaticMarkup(
    <KnowledgeScreen
      title="Faro"
      sections={{ documents: "/knowledge", catalogue: "/knowledge/catalogue" }}
      documents={[
        {
          id: "d1",
          name: "Guía.pdf",
          href: "/knowledge/documents/d1",
          type: "pdf",
          size: "48 páginas",
          chunks: "52",
          status: options.outdated ? "ready" : "failed",
          outdated: options.outdated,
          updated: "hoy",
          retryAction: action,
          deleteAction: action,
        },
      ]}
      add={{
        uploadUrl: `/api/knowledge/documents?bot=${BOT}`,
        limits: { text: 200_000 },
        error: options.error,
        openKey: options.error && "file-error",
      }}
      textAction={async () => ({})}
      outdated={options.outdated ? plural("es", k.outdated, 1) : undefined}
      canEditAgent={options.admin}
      agent={options.admin ? { enabled: true, inUse: true, action: async () => ({}) } : undefined}
      models={
        options.admin
          ? {
              modelsUrl: "https://example.com/models",
              providersUrls: { embedding: "https://example.com/qwen#providers" },
              texts: k.models.texts,
              embedding: { values: { model: "qwen/qwen3-embedding-8b", provider: "", providerMode: "prefer" }, action: async () => ({}) },
              rerank: { values: { enabled: false, model: "", provider: "", providerMode: "prefer" }, action: async () => ({}) },
            }
          : undefined
      }
      texts={k.texts}
    />,
  );
}

describe("KnowledgeScreen", () => {
  it("posts the file form to the upload route as multipart, and the text form as an action", () => {
    const html = page({ admin: true });
    const forms = [...html.matchAll(/<form[^>]*>/g)].map((m) => m[0]);
    const upload = forms.filter((tag) => tag.includes(`action="/api/knowledge/documents?bot=${BOT}"`));
    expect(upload).toHaveLength(1);
    expect(upload[0]).toContain('method="post"');
    // React writes the attribute as encType; HTML attribute names are case-insensitive.
    expect(upload[0]).toMatch(/enctype="multipart\/form-data"/i);
    expect(html).toContain('name="file"');
    // The panel's words, not the browser's "Choose file / No file chosen".
    expect(html).toContain(k.texts.add.file.picker.choose);
    expect(html).toContain(k.texts.add.file.picker.none);
    expect(html).toContain('name="text"');
  });

  it("shows the agent switch to the admin and never to a client user", () => {
    expect(page({ admin: true })).toContain('name="agentEnabled"');
    const client = page({ admin: false });
    expect(client).toContain("Guía.pdf");
    expect(client).not.toContain('name="agentEnabled"');
    expect(client).not.toContain(k.texts.agent.label);
  });

  it("shows the admin the search models, with the 1536-dimension notice, and never a client user", () => {
    const html = page({ admin: true });
    expect(html).toContain(k.models.texts.embedding.title);
    expect(html).toContain(k.models.texts.embedding.dimensions);
    expect(html).toContain('value="qwen/qwen3-embedding-8b"');
    expect(html).toContain('name="rerankEnabled"');
    // One provider pattern for every model: the same two fields in each card.
    expect([...html.matchAll(/name="providerMode"/g)]).toHaveLength(2);
    const client = page({ admin: false });
    expect(client).not.toContain(k.models.texts.embedding.title);
    expect(client).not.toContain('name="rerankEnabled"');
    expect(client).not.toContain("qwen/qwen3-embedding-8b");
  });

  it("tells a ready document of another embedding model to be reindexed, instead of saying it is ready", () => {
    const html = page({ admin: false, outdated: true });
    expect(html).toContain(k.texts.document.outdated);
    expect(html).not.toContain(k.texts.document.status.ready);
    expect(html).toContain(k.texts.outdatedLabel);
    expect(html).toContain("reindex-knowledge");
  });

  it("reopens the dialog with the refusal the upload route redirected with", () => {
    const html = page({ admin: false, error: { mode: "file", code: "no_text" } });
    expect(html).toContain(k.texts.add.errors.no_text);
  });
});
