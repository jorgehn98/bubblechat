// A saved secret never reaches the browser: the MCP template is a Server Component that makes its headers
// safe before the client form gets them, and the webhook editor's form never renders a secret's value.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { McpServerTemplate } from "@/ui/templates/tools/McpServerTemplate";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";

import { noop } from "../../_actions";
import { copy } from "../mcp-server/_copy";
import { limits, savedServer, tools } from "../mcp-server/_sample";
import { limits as webhookLimits, savedTool } from "../webhook/_sample";
import { keepState } from "./_actions";

const SECRET = "Bearer s3cr3t-do-not-render";
// What a caller that held the stored header might pass by mistake: a secret with its value, plain and encrypted.
const leaky = { name: "Authorization", secret: true, value: SECRET, valueEnc: "v1:aes-gcm:c2VjcmV0" };
const plain = { name: "X-Source", secret: false, value: "bubblechat" };

const c = copy.es;
const m = dictionary("es");

describe("saved secrets of the tool screens", () => {
  it("renders an MCP server's saved secret as saved, with no value, even if a value is passed", () => {
    const html = renderToStaticMarkup(
      <McpServerTemplate
        title="t"
        subtitle="s"
        backHref="/b"
        backLabel="Faro"
        initial={{ ...savedServer, headers: [leaky, plain] }}
        limits={limits}
        texts={{ ...c.texts, headers: m.tools.editor.headers }}
        action={keepState}
      />,
    );
    expect(html).not.toContain("s3cr3t");
    expect(html).not.toContain("c2VjcmV0");
    expect(html).toContain(m.tools.editor.headers.saved);
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain('name="headers.0.value"');
    // The plain one is a plain one: its value is shown.
    expect(html).toContain('value="bubblechat"');
  });

  it("renders a webhook's saved secret as saved, with no value, even if a value is passed", () => {
    const html = renderToStaticMarkup(
      <WebhookEditorTemplate
        title="t"
        subtitle="s"
        backHref="/b"
        backLabel="Faro"
        initial={{ ...savedTool, headers: [leaky as never, plain] }}
        limits={webhookLimits}
        texts={m.tools.editor}
        action={keepState}
      />,
    );
    expect(html).not.toContain("s3cr3t");
    expect(html).not.toContain("c2VjcmV0");
    expect(html).toContain(m.tools.editor.headers.saved);
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain('name="headers.0.value"');
  });
});

describe("the tools table", () => {
  const render = (state: "listed" | "changed") =>
    renderToStaticMarkup(
      <McpServerTemplate
        title="t"
        subtitle="s"
        backHref="/b"
        backLabel="Faro"
        initial={savedServer}
        limits={limits}
        texts={{ ...c.texts, headers: m.tools.editor.headers }}
        action={keepState}
        saved={{
          name: "lumbre",
          connection: { status: "never" },
          tools: tools("es", state),
          removed: [],
          refreshAction: noop,
          optionsAction: noop,
          testAction: keepState,
          deleteAction: noop,
        }}
      />,
    );
  /** The dialog that opens for a tool (its options, or its review): what is between its own `<dialog` and the next one. */
  const dialogOf = (html: string, name: string) => {
    const titles = [c.texts.options.title, c.texts.review.title].map((title) => `>${title.replace("{name}", name)}<`);
    return html.split("<dialog").find((chunk) => titles.some((title) => chunk.includes(title))) ?? "";
  };

  it("cannot switch on an unsupported tool: its switch is disabled and nothing is posted", () => {
    const dialog = dialogOf(render("listed"), "lumbre_export_catalogue");
    expect(dialog).not.toBe("");
    const switchInput = /<input[^>]*role="switch"[^>]*>/.exec(dialog)?.[0] ?? "";
    expect(switchInput).toContain("disabled");
    expect(dialog).not.toContain('name="remoteName"');
    expect(dialog).toContain("schema_too_large");
  });

  it("lets a supported tool be switched on, posting enabled=1", () => {
    const dialog = dialogOf(render("listed"), "lumbre_list_warehouses");
    const switchInput = /<input[^>]*role="switch"[^>]*>/.exec(dialog)?.[0] ?? "";
    expect(switchInput).not.toContain("disabled");
    expect(switchInput).toContain('name="enabled"');
    expect(switchInput).toContain('value="1"');
    expect(dialog).toContain('name="remoteName" value="list_warehouses"');
  });

  it("approves a changed tool by switching it on and keeping its options, not resetting them", () => {
    const dialog = dialogOf(render("changed"), "lumbre_reserve_item");
    expect(dialog).toContain('name="enabled" value="1"');
    expect(dialog).toContain('name="personalData" value="1"');
    expect(dialog).toContain('name="recordFields" value="reference"');
    // Before and after, both as text.
    expect(dialog).toContain("Reserve units of an item for a customer.");
    expect(dialog).toContain("email them a confirmation");
  });
});
