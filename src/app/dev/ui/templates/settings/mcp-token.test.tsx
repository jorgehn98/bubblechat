// @vitest-environment happy-dom
// An MCP token is shown once: only the render that has `created` carries it, and only inside its dialog.
// An inactive token cannot be revoked again, and at the limit nothing of the creation form can be used.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { McpAccessTemplate, type McpAccessTemplateProps } from "@/ui/templates/settings/McpAccessTemplate";

import { copy } from "./_copy";
import { MCP_ENDPOINT, MCP_EXAMPLES, MCP_SAMPLE, mcpTokens } from "./_sample";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es.mcp;
const noop = () => {};
const base: McpAccessTemplateProps = {
  texts: c,
  hrefs: { general: "#g", billing: "#b", railway: "#r", analytics: "#a", mcp: "#m" },
  tokens: mcpTokens("es"),
  endpoint: MCP_ENDPOINT,
  examples: MCP_EXAMPLES,
  actions: { create: noop, revoke: () => noop },
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
async function mount(props: Partial<McpAccessTemplateProps> = {}): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<McpAccessTemplate {...base} {...props} />));
  return host;
}

describe("McpAccessTemplate", () => {
  it("carries the token only when it was just created, and only inside its dialog, which opens", async () => {
    const created = { name: "Informe", token: MCP_SAMPLE, personalData: false };
    const el = await mount();
    expect(el.innerHTML).not.toContain(MCP_SAMPLE);

    await act(async () => root?.render(<McpAccessTemplate {...base} created={created} />));
    const dialog = [...el.querySelectorAll("dialog")].find((d) => d.textContent.includes(MCP_SAMPLE));
    expect(dialog?.open).toBe(true);
    dialog?.remove();
    expect(el.innerHTML).not.toContain(MCP_SAMPLE);
  });

  it.each([false, true])("disables the whole creation form and says why at the limit: %s", async (limitReached) => {
    const el = await mount({ limitReached });
    const form = el.querySelector("input[name=name]")!.closest("form")!;
    const controls = [...form.querySelectorAll("input, select, button")];
    expect(controls).toHaveLength(4);
    expect(controls.map((control) => control.closest("fieldset[disabled]") !== null)).toEqual(controls.map(() => limitReached));
    expect(el.textContent.includes(c.create.limit)).toBe(limitReached);
  });

  it("offers to revoke the active tokens and not the revoked or expired ones", async () => {
    const el = await mount();
    const rows = [...el.querySelectorAll("tbody tr")];
    const offered = base.tokens.map((token, i) => [token.status, rows[i]?.querySelector("button") !== null]);
    expect(offered).toEqual([
      ["active", true],
      ["active", true],
      ["revoked", false],
      ["expired", false],
    ]);
  });
});
