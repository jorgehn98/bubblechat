// Admin-only controls must not reach a client user's markup, even when the
// caller passes the admin data by mistake: the template decides by `canEditAgent`.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { KnowledgeDocumentsTemplate } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";
import type { KnowledgeDocumentsTemplateProps } from "@/ui/templates/knowledge/KnowledgeDocumentsTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";

const c = copy.es;

function props(canEditAgent: boolean): KnowledgeDocumentsTemplateProps {
  return {
    title: "Faro",
    sections: { documents: "/d", catalogue: "/c" },
    documents: [
      {
        id: "d-1",
        name: "Preguntas frecuentes.md",
        href: "/d/1",
        type: "md",
        size: "22 KB",
        chunks: "14",
        status: "ready",
        updated: "hoy 10:42",
        deleteAction: noop,
      },
    ],
    add: { fileAction: noop, textAction: noop, limits: { text: 200_000 } },
    canEditAgent,
    agent: { enabled: true, inUse: true, action: noop },
    texts: c.texts,
  };
}

describe("KnowledgeDocumentsTemplate admin controls", () => {
  it("renders the agent switch for the admin", () => {
    const html = renderToStaticMarkup(<KnowledgeDocumentsTemplate {...props(true)} />);
    expect(html).toContain('name="agentEnabled"');
  });

  it("renders no agent switch or card for a client user, even with agent data", () => {
    const html = renderToStaticMarkup(<KnowledgeDocumentsTemplate {...props(false)} />);
    expect(html).toContain("Preguntas frecuentes.md");
    expect(html).not.toContain('name="agentEnabled"');
    expect(html).not.toContain(c.texts.agent.label);
  });
});