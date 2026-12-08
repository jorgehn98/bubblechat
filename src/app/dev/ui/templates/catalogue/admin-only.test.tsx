// The agent switch is the only admin control of the catalogue (client users
// import, edit and export too): it must not reach a client user's markup,
// even when the caller passes the agent data by mistake.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CatalogueTemplate } from "@/ui/templates/catalogue/CatalogueTemplate";
import type { CatalogueTemplateProps } from "@/ui/templates/catalogue/CatalogueTemplate";

import { noop } from "../../_actions";
import { copy } from "./_copy";
import { REF_KEY, columns, rows } from "./_sample";

const c = copy.es;

function props(canEditAgent: boolean): CatalogueTemplateProps {
  return {
    header: { title: c.title },
    columns,
    refKey: REF_KEY,
    rows: rows.map((r) => ({ ...r, href: "/row" })),
    search: { action: "/catalogue", name: "q", clearHref: "/catalogue" },
    links: { import: "/import", addRow: "/new" },
    exportCsv: { action: "/export" },
    columnsForm: { action: noop },
    canEditAgent,
    agent: { enabled: true, description: c.agentDescription, action: noop },
    texts: c.texts,
  };
}

describe("CatalogueTemplate admin controls", () => {
  it("renders the agent switch for the admin", () => {
    const html = renderToStaticMarkup(<CatalogueTemplate {...props(true)} />);
    expect(html).toContain('name="agentEnabled"');
  });

  it("renders no agent switch for a client user, even with agent data", () => {
    const html = renderToStaticMarkup(<CatalogueTemplate {...props(false)} />);
    expect(html).not.toContain('name="agentEnabled"');
    expect(html).not.toContain(c.texts.agent.label);
    expect(html).not.toContain(c.agentDescription);
    // What client users can do stays.
    expect(html).toContain(c.texts.toolbar.import);
    expect(html).toContain(c.texts.toolbar.export);
  });
});