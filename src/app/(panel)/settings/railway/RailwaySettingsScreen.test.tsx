// @vitest-environment happy-dom
// The token, workspace and price forms share one action: a result of one, or of another command of the screen, leaves
// what is typed in the others as it is.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { copy } from "@/app/dev/ui/templates/settings/_copy";
import { EFFECTIVE_FROM, prices, projects, WORKSPACE_ID } from "@/app/dev/ui/templates/settings/_sample";

import type { RailwaySettingsState } from "./actions";
import { RailwaySettingsScreen } from "./RailwaySettingsScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es;
const action = vi.fn<(previous: RailwaySettingsState, formData: FormData) => Promise<RailwaySettingsState>>();

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  action.mockReset().mockResolvedValue({ notice: { tone: "success", text: "Hecho." } });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = (status: "failed" | "disconnected") =>
  act(async () =>
    root.render(
      <RailwaySettingsScreen
        texts={c.railway}
        hrefs={{ general: "#g", billing: "#b", railway: "#r", analytics: "#a" }}
        connection={{ status, workspaceId: status === "failed" ? WORKSPACE_ID : null, lastSync: null, error: null }}
        projectTokens={{ rows: [] }}
        projects={{ rows: projects("es"), refreshed: null }}
        prices={{ rows: prices("es", c.sample.fromStart), measurements: c.sample.measurements, effectiveFrom: EFFECTIVE_FROM.es }}
        action={action}
      />,
    ),
  );
const input = (name: string) => host.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
const submit = (form: HTMLFormElement | null | undefined) => act(async () => form?.querySelector<HTMLButtonElement>("button[type=submit]")?.click());

it("keeps a price and a workspace being typed when the sync is asked for, and each when the other is saved", async () => {
  await mount("failed");
  input("usdPerUnit").value = "0,0005";
  input("workspaceId").value = "ws_typed";
  input("token").value = "a-pasted-token";
  await submit([...host.querySelectorAll("form")].find((form) => form.textContent?.includes(c.railway.connection.sync.label)));
  expect(action.mock.lastCall?.[1].get("intent")).toBe("sync");
  expect([input("usdPerUnit").value, input("workspaceId").value, input("token").value]).toEqual(["0,0005", "ws_typed", "a-pasted-token"]);

  await submit(input("usdPerUnit").form);
  expect([input("usdPerUnit").value, input("workspaceId").value, input("token").value]).toEqual(["", "ws_typed", "a-pasted-token"]);

  input("usdPerUnit").value = "0,0006";
  await submit(input("workspaceId").form);
  expect([input("usdPerUnit").value, input("workspaceId").value, input("token").value]).toEqual(["0,0006", "", ""]);
});

it("keeps a refused price and a refused workspace after another command", async () => {
  await mount("disconnected");
  action.mockResolvedValueOnce({ priceValues: { measurement: "NETWORK_TX_GB", usdPerUnit: "0,0x" }, priceErrors: { price: "No vale." } });
  await submit(input("usdPerUnit").form);
  action.mockResolvedValueOnce({ connectForm: { workspaceId: "ws_wrong", errors: { workspaceId: "No vale." } } });
  await submit(input("workspaceId").form);
  expect(document.activeElement).toBe(input("workspaceId"));

  // The first token field is the project token's.
  await submit(input("token").form);
  expect(action.mock.lastCall?.[1].get("intent")).toBe("token");
  expect([input("usdPerUnit").value, input("workspaceId").value]).toEqual(["0,0x", "ws_wrong"]);
});
