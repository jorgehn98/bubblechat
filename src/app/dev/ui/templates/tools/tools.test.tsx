// A saved secret never reaches the browser: the MCP template and the webhook editor are Server Components that
// make every header safe before their client form gets it, and the form never renders a secret's value.
import { isValidElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";
import { McpServerForm } from "@/ui/templates/tools/McpServerForm";
import { McpServerTemplate } from "@/ui/templates/tools/McpServerTemplate";
import type { McpConnection } from "@/ui/templates/tools/McpServerTemplate";
import { WebhookEditorForm } from "@/ui/templates/tools/WebhookEditorForm";
import { WebhookEditorTemplate } from "@/ui/templates/tools/WebhookEditorTemplate";

import { noop } from "../../_actions";
import { copy } from "../mcp-server/_copy";
import { limits, reviewedFingerprint, savedServer, tools } from "../mcp-server/_sample";
import { limits as webhookLimits, savedTool } from "../webhook/_sample";
import { keepState } from "./_actions";

const SECRET = "Bearer s3cr3t-do-not-render";
const ENCRYPTED = "v1:aes-gcm:c2VjcmV0";
// What a caller that held the stored header might pass by mistake: a secret with its value, plain and encrypted.
const leaky = { name: "Authorization", secret: true, value: SECRET, valueEnc: ENCRYPTED };
const plain = { name: "X-Source", secret: false, value: "bubblechat" };

const c = { ...copy.es, texts: dictionary("es").tools.mcp.editor.screen };
const m = dictionary("es");

/** The props of the first element of `type` in a tree, as the Server Component handed them on (it has no hooks, so it can be called). */
function propsOf(node: ReactNode, type: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => propsOf(child as ReactNode, type)).find((found) => found !== undefined);
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  return node.type === type ? node.props : propsOf(node.props.children, type);
}

/** Nothing of the secret may be in what goes to the browser, whatever the route it took. */
function expectNoSecret(text: string) {
  expect(text).not.toContain("s3cr3t");
  expect(text).not.toContain("c2VjcmV0");
}

const typed = { prefix: "lumbre", url: "https://mcp.lumbrenorte.example/inventory", timeoutSeconds: "10", enabled: true };

describe("the saved secrets of the tool screens never reach the browser", () => {
  const mcp = (rest: Partial<Parameters<typeof McpServerTemplate>[0]> = {}): Parameters<typeof McpServerTemplate>[0] => ({
    title: "t",
    subtitle: "s",
    backHref: "/b",
    backLabel: "Faro",
    initial: { ...savedServer, headers: [leaky, plain] },
    limits,
    texts: { ...c.texts, headers: m.tools.editor.headers },
    action: keepState,
    ...rest,
  });
  const webhook = (rest: Partial<Parameters<typeof WebhookEditorTemplate>[0]> = {}): Parameters<typeof WebhookEditorTemplate>[0] => ({
    title: "t",
    subtitle: "s",
    backHref: "/b",
    backLabel: "Faro",
    initial: { ...savedTool, headers: [leaky, plain] },
    limits: webhookLimits,
    texts: m.tools.editor,
    action: keepState,
    ...rest,
  });
  // A refused save that the page opens the form with: the typed values, a secret among them.
  const refused = { errors: { url: "x" }, values: { ...typed, headers: [leaky, plain] } };

  it("makes an MCP server's headers safe through `initial` and `initialState`, for the client form and in the page", () => {
    const given = mcp({ initialState: refused });
    const props = propsOf(McpServerTemplate(given), McpServerForm);
    expect(props).toBeDefined();
    expectNoSecret(JSON.stringify(props));
    expect(JSON.stringify(props?.initial)).toContain("bubblechat");

    const html = renderToStaticMarkup(<McpServerTemplate {...given} />);
    expectNoSecret(html);
    expect(html).toContain(m.tools.editor.headers.saved);
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain('name="headers.0.value"');
    // The plain one is a plain one: its value is shown.
    expect(html).toContain('value="bubblechat"');
  });

  it("makes a webhook's headers safe through `initial` and `initialState`, for the client form and in the page", () => {
    const given = webhook({ initialState: { errors: { url: "x" }, values: { ...savedTool, headers: [leaky, plain] } } });
    const props = propsOf(WebhookEditorTemplate(given), WebhookEditorForm);
    expect(props).toBeDefined();
    expectNoSecret(JSON.stringify(props));
    expect(JSON.stringify(props?.initial)).toContain("bubblechat");

    const html = renderToStaticMarkup(<WebhookEditorTemplate {...given} />);
    expectNoSecret(html);
    expect(html).toContain(m.tools.editor.headers.saved);
    expect(html).toContain('name="headers.0.keep"');
    expect(html).not.toContain('name="headers.0.value"');
  });

  it("keeps a secret that was typed in a refused save as a secret to type again, still with no value", () => {
    const pending = { ...leaky, pending: true };
    const props = propsOf(McpServerTemplate(mcp({ initialState: { values: { ...typed, headers: [pending] } } })), McpServerForm);
    expect(props?.initialState).toMatchObject({ values: { headers: [{ name: "Authorization", secret: true, pending: true }] } });
    expectNoSecret(JSON.stringify(props));
  });
});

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

describe("the tools table", () => {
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
    // The version the admin reviewed: the action refuses the approval if the server has changed it again.
    expect(dialog).toContain(`name="fingerprint" value="${reviewedFingerprint}"`);
    expect(dialog).toContain('name="personalData" value="1"');
    expect(dialog).toContain('name="recordFields" value="reference"');
    // Before and after, both as text.
    expect(dialog).toContain("Reserve units of an item for a customer.");
    expect(dialog).toContain("email them a confirmation");
  });
});

const saved = (connection: McpConnection) => ({
  name: "lumbre",
  connection,
  tools: tools("es", "listed"),
  removed: [],
  refreshAction: noop,
  optionsAction: noop,
  testAction: keepState,
  deleteAction: noop,
});
const page = (rest: Partial<Parameters<typeof McpServerTemplate>[0]>) =>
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
      {...rest}
    />,
  );

describe("the connection and the page notice", () => {
  it("shows what a redirect after an action says, as an alert when it is a refusal", () => {
    const html = page({ notice: { tone: "danger", text: c.notices.cap }, saved: saved({ status: "never" }) });
    expect(html).toContain(c.notices.cap);
    expect(html).toContain('role="alert"');
  });

  it("does not announce a failed or a down connection that is only the state the page loads with", () => {
    const failed = page({
      saved: saved({ status: "failed", error: { code: "http_401", text: c.connection.unauthorized, at: "ayer" } }),
    });
    expect(failed).toContain("http_401");
    expect(failed).not.toContain('role="alert"');
    const down = page({ saved: saved({ status: "down", downSince: "11:20" }) });
    expect(down).toContain("11:20");
<<<<<<< HEAD
    // The buttons keep an empty status region for their loading label; none says anything.
    expect(down).not.toMatch(/role="status"[^>]*>(?!<\/span>)/);
=======
    // The page's status regions are mounted empty, ready for a result: none holds the connection's state.
    expect(down).not.toMatch(/role="status"[^>]*>(?!<\/div>)/);
>>>>>>> bubblechat-v1-t66-panel
  });
});
