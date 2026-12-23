// @vitest-environment happy-dom
// The Railway token is pasted once and never shown again: the field has no value, not even after a refusal,
// and it is only offered while there is no working connection.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { RailwaySettingsTemplate, type RailwaySettingsTemplateProps } from "@/ui/templates/settings/RailwaySettingsTemplate";

import { copy } from "./_copy";
import { EFFECTIVE_FROM, prices, projects, projectTokens, WORKSPACE_ID } from "./_sample";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const c = copy.es;
const noop = () => {};
const base: RailwaySettingsTemplateProps = {
  texts: c.railway,
  hrefs: { general: "#g", billing: "#b", railway: "#r", analytics: "#a" },
  connection: { status: "connected", workspaceId: WORKSPACE_ID, lastSync: "hace 12 min", error: null },
  projectTokens: { rows: [] },
  projects: { rows: projects("es"), refreshed: "hace 3 min" },
  prices: { rows: prices("es", c.sample.fromStart), measurements: c.sample.measurements, effectiveFrom: EFFECTIVE_FROM.es },
  actions: { connect: noop, disconnect: noop, syncNow: noop, refreshProjects: noop, saveProjectToken: noop, removeProjectToken: () => noop, setPrice: noop },
};

let root: Root | undefined;
let host: HTMLElement | undefined;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
async function mount(props: Partial<RailwaySettingsTemplateProps>): Promise<HTMLElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<RailwaySettingsTemplate {...base} {...props} />));
  return host;
}

describe("Railway token field", () => {
  it("is a password field with no value, and a refusal comes back as its error with the field still empty", async () => {
    const el = await mount({
      connection: { status: "disconnected", workspaceId: null, lastSync: null, error: null },
      connectForm: { workspaceId: "ws_typed", errors: { token: c.sample.tokenRefused } },
    });
    const token = el.querySelector<HTMLInputElement>("input[name=token]");
    expect(token?.type).toBe("password");
    expect(token?.value).toBe("");
    expect(token?.hasAttribute("value")).toBe(false);
    expect(token?.autocomplete).toBe("off");
    expect(el.textContent).toContain(c.sample.tokenRefused);
    expect(el.querySelector<HTMLInputElement>("input[name=workspaceId]")?.value).toBe("ws_typed");
  });

  it.each([
    ["connected", false],
    ["failed", true],
    ["disconnected", true],
  ] as const)("is offered when %s: %s", async (status, offered) => {
    const el = await mount({ connection: { status, workspaceId: WORKSPACE_ID, lastSync: null, error: null } });
    expect(el.querySelector("input[name=token]") !== null).toBe(offered);
  });

  it("says that the token can modify the whole workspace, whatever the state", async () => {
    for (const status of ["connected", "failed", "disconnected"] as const) {
      const el = await mount({ connection: { status, workspaceId: null, lastSync: null, error: null } });
      expect(el.textContent).toContain("puede modificar todos los proyectos del workspace, incluido el de BubbleChat");
      act(() => root?.unmount());
      el.remove();
    }
  });
});

const tokenForm = (el: HTMLElement) => el.querySelector<HTMLInputElement>("input[name=token]")?.closest("form") ?? null;

describe("Railway project tokens", () => {
  const off = { status: "disconnected", workspaceId: null, lastSync: null, error: null } as const;

  it("takes a token in a password field that never has a value, not even after a refusal", async () => {
    const el = await mount({ connection: off, projectTokenForm: { errors: { token: c.sample.tokenRefused } } });
    const forms = [...el.querySelectorAll<HTMLInputElement>("input[name=token]")];
    // With nothing connected both ways are offered; the first is the project token's.
    expect(forms).toHaveLength(2);
    expect(forms.every((field) => field.type === "password" && field.value === "" && !field.hasAttribute("value"))).toBe(true);
    expect(el.textContent).toContain(c.sample.tokenRefused);
    expect(el.textContent).toContain("Mejor aún, usa tokens de proyecto");
  });

  it("with project tokens, lists them, lets a token replace one of theirs and offers no workspace token", async () => {
    const el = await mount({ connection: off, projectTokens: { rows: projectTokens("es", c.sample.railwayError) }, projectTokenForm: { projectId: "p-ribera" } });
    expect(el.querySelectorAll("input[name=token]")).toHaveLength(1);
    expect(el.querySelector("input[name=workspaceId]")).toBeNull();
    expect(el.textContent).toContain("ciclos-alameda-prod");
    expect(el.textContent).toContain(c.sample.railwayError.code);
    const project = tokenForm(el)?.querySelector<HTMLSelectElement>("select[name=projectId]");
    expect([...(project?.options ?? [])].map((option) => option.value)).toEqual(["", "p-alameda", "p-ribera"]);
    expect(project?.value).toBe("p-ribera");
  });

  it("after a result, shows one empty token form and one of each card, whatever was typed before", async () => {
    const [first, second] = projectTokens("es", c.sample.railwayError);
    const el = await mount({ connection: off, projectTokens: { rows: [first!] }, formKey: { token: 1, connect: 1, price: 1 } });
    const typed = el.querySelector<HTMLInputElement>("input[name=token]")!;
    typed.value = "a-pasted-project-token";
    // A saved token: the screen mounts the forms again with a new key, and the table has one row more.
    await act(async () => root?.render(<RailwaySettingsTemplate {...base} connection={off} projectTokens={{ rows: [first!, second!] }} formKey={{ token: 2, connect: 1, price: 1 }} />));
    const tokens = [...el.querySelectorAll<HTMLInputElement>("input[name=token]")];
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.value).toBe("");
    const titles = [...el.querySelectorAll("h2")].map((heading) => heading.textContent);
    expect(titles.filter((title) => title === c.railway.projectTokens.form.title)).toHaveLength(1);
    expect(titles.filter((title) => title === c.railway.prices.form.title)).toHaveLength(1);
    expect(el.querySelectorAll("form select[name=measurement]")).toHaveLength(1);
  });

  it("names each token's environment, and shows its id only when Railway gave no name", async () => {
    const el = await mount({ connection: off, projectTokens: { rows: projectTokens("es", c.sample.railwayError) } });
    const table = el.querySelector("table")!;
    const column = [...table.querySelectorAll("thead th")].findIndex((header) => header.textContent === c.railway.projectTokens.columns.environment);
    const cells = [...table.querySelectorAll("tbody tr")].map((row) => row.children[column]?.textContent);
    expect(cells).toEqual(["production", "env_production"]);
  });

  it("offers no project token while a workspace token is connected", async () => {
    const el = await mount({});
    expect(el.querySelector("input[name=token]")).toBeNull();
    expect(el.textContent).toContain(c.railway.projectTokens.workspaceConnected);
  });
});

describe("Railway price form", () => {
  it("comes back from a refusal on the measurement and price it was sent with", async () => {
    const el = await mount({ priceValues: { measurement: "NETWORK_TX_GB", usdPerUnit: "0,0x" }, priceErrors: { price: "no" } });
    expect(el.querySelector<HTMLSelectElement>("select[name=measurement]")?.value).toBe("NETWORK_TX_GB");
    expect(el.querySelector<HTMLInputElement>("input[name=usdPerUnit]")?.value).toBe("0,0x");
  });
});
