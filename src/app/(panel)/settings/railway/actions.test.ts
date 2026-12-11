// The Railway token is pasted once: no response of the settings action carries it back, whatever fails.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { InvalidInputError, NotFoundError } from "@/platform/domain";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const infra = vi.hoisted(() => ({
  addProjectToken: vi.fn<Double>(),
  connectRailway: vi.fn<Double>(),
  disconnectRailway: vi.fn<Double>(),
  refreshProjects: vi.fn<Double>(),
  removeProjectToken: vi.fn<Double>(),
  replaceProjectToken: vi.fn<Double>(),
  setPrice: vi.fn<Double>(),
  syncNow: vi.fn<Double>(),
  MEASUREMENTS: ["CPU_USAGE"],
}));
vi.mock("@/cores/infra", () => infra);
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: { kind: "admin", userId: "u" } }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("next/cache", () => ({ refresh: vi.fn<Double>() }));

import { railwaySettingsAction } from "./actions";

const TOKEN = "railway-token-sample-value"; // gitleaks:allow (sample)
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

beforeEach(() => vi.clearAllMocks());

describe("railwaySettingsAction", () => {
  it.each([
    [{ token: "graphql_unauthorized" }, "token", "Railway rechazó el token"],
    [{ token: "http_500" }, "token", "error HTTP 500"],
    [{ workspaceId: "workspace_has_links" }, "workspaceId", "vinculado a un cliente"],
  ] as const)("words a refused connection %o by its code, without the token", async (fields, field, text) => {
    infra.connectRailway.mockRejectedValue(new InvalidInputError(fields));
    const state = await railwaySettingsAction({}, form({ intent: "connect", token: TOKEN, workspaceId: "ws_1" }));
    expect(state.connectForm?.errors?.[field]).toContain(text);
    expect(state.connectForm?.workspaceId).toBe("ws_1");
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  it.each([
    ["graphql_unauthorized", "no es un token de proyecto"],
    ["workspace_connected", "desconéctalo antes"],
    ["other_project", "es de otro proyecto"],
    ["invalid", "cópialo entero"],
  ])("words a refused project token %s by its code, without the token", async (code, text) => {
    infra.replaceProjectToken.mockRejectedValue(new InvalidInputError({ token: code }));
    const state = await railwaySettingsAction({}, form({ intent: "token", token: TOKEN, projectId: "proj-a" }));
    expect(state.projectTokenForm?.errors?.token).toContain(text);
    expect(state.projectTokenForm?.projectId).toBe("proj-a");
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  it("adds a token for a new project, and replaces the token of the project chosen", async () => {
    await railwaySettingsAction({}, form({ intent: "token", token: TOKEN, projectId: "" }));
    expect(infra.addProjectToken).toHaveBeenCalledWith(expect.anything(), { token: TOKEN });
    await railwaySettingsAction({}, form({ intent: "token", token: TOKEN, projectId: "proj-a" }));
    expect(infra.replaceProjectToken).toHaveBeenCalledWith(expect.anything(), { projectId: "proj-a", token: TOKEN });
  });

  it("says that the project no longer has a token, when another session removed it or the page sent a stale id", async () => {
    infra.replaceProjectToken.mockRejectedValueOnce(new NotFoundError());
    const replaced = await railwaySettingsAction({}, form({ intent: "token", token: TOKEN, projectId: "proj-a" }));
    expect(replaced.notice).toEqual({ tone: "danger", text: expect.stringContaining("ya no tiene token") });
    expect(JSON.stringify(replaced)).not.toContain(TOKEN);
    infra.removeProjectToken.mockRejectedValueOnce(new InvalidInputError({ projectId: "invalid" }));
    const removed = await railwaySettingsAction({}, form({ intent: "removeToken", projectId: "../x" }));
    expect(removed.notice).toEqual({ tone: "danger", text: expect.stringContaining("Recarga la página") });
  });

  it("says why a token cannot be removed while its project is linked", async () => {
    infra.removeProjectToken.mockRejectedValueOnce(new InvalidInputError({ projectId: "project_linked" }));
    const state = await railwaySettingsAction({}, form({ intent: "removeToken", projectId: "proj-a" }));
    expect(state.notice).toEqual({ tone: "danger", text: expect.stringContaining("Desvincúlalo antes") });
  });

  it("keeps the chosen measurement and the typed price of a refused one", async () => {
    infra.setPrice.mockRejectedValueOnce(new InvalidInputError({ usdPerUnit: "invalid" }));
    const state = await railwaySettingsAction({}, form({ intent: "price", measurement: "CPU_USAGE", usdPerUnit: "0,00x" }));
    expect(state.priceValues).toEqual({ measurement: "CPU_USAGE", usdPerUnit: "0,00x" });
    expect(state.priceErrors?.price).toBeDefined();
  });

  it("sets a new price from the first day of the current month", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-08T10:00:00Z") });
    await railwaySettingsAction({}, form({ intent: "price", measurement: "CPU_USAGE", usdPerUnit: "0,0005" }));
    expect(infra.setPrice).toHaveBeenCalledWith(expect.anything(), { measurement: "CPU_USAGE", usdPerUnit: "0.0005", effectiveFrom: "2026-12-01" });
    vi.useRealTimers();
  });
});
