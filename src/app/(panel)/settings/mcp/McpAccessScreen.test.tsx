// @vitest-environment happy-dom
// The new token stays in the browser: it fills the examples of its dialog, and no later action sends it back.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { copy } from "@/app/dev/ui/templates/settings/_copy";
import { MCP_ENDPOINT, MCP_SAMPLE, mcpTokens } from "@/app/dev/ui/templates/settings/_sample";

import type { McpAccessState } from "./actions";
import { McpAccessScreen } from "./McpAccessScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("McpAccessScreen", () => {
  it("puts the new token in the client examples and sends no result back to the server", async () => {
    const create = vi.fn<(formData: FormData) => Promise<McpAccessState>>(async () => ({
      created: { name: "Informe", token: MCP_SAMPLE, personalData: false },
    }));
    const revoke = vi.fn<(tokenId: string) => Promise<McpAccessState>>(async () => ({ notice: { tone: "success", text: "revoked" } }));
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const tokens = mcpTokens("es");
    await act(async () =>
      root?.render(
        <McpAccessScreen
          texts={copy.es.mcp}
          hrefs={{ general: "#g", billing: "#b", railway: "#r", analytics: "#a", mcp: "#m" }}
          tokens={tokens}
          endpoint={MCP_ENDPOINT}
          create={create}
          revoke={revoke}
        />,
      ),
    );
    const creationForm = () => host!.querySelector("input[name=name]")!.closest("form")!;
    const submitCreation = async () => {
      creationForm().querySelector<HTMLInputElement>("input[name=name]")!.value = "Informe";
      await act(async () => creationForm().querySelector<HTMLButtonElement>("button[type=submit]")!.click());
    };

    await submitCreation();
    const examples = [...host.querySelectorAll("dialog pre")].map((pre) => pre.textContent);
    expect(examples).toEqual([
      `claude mcp add --transport http bubblechat ${MCP_ENDPOINT} --header "Authorization: Bearer ${MCP_SAMPLE}"`,
      `{"mcp":{"servers":{"bubblechat":{"type":"remote","url":"${MCP_ENDPOINT}","headers":{"Authorization":"Bearer ${MCP_SAMPLE}"}}}}}`,
    ]);

    await submitCreation();
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]).toHaveLength(1);
    expect(JSON.stringify([...(create.mock.calls[1]![0] as FormData)])).not.toContain(MCP_SAMPLE);

    await act(async () => host!.querySelector<HTMLButtonElement>("tbody dialog form button[type=submit]")!.click());
    expect(revoke.mock.calls).toEqual([[tokens[0]!.id]]);
    // The result that held the token is gone with the next one.
    expect(host.innerHTML).not.toContain(MCP_SAMPLE);
  });
});
