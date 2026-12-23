// Saving a client's infrastructure source can delete its Railway links: these are the cases where it must not.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, InvalidInputError } from "@/platform/domain";

/** A core function replaced in this test. */
type Double = (...args: unknown[]) => unknown;

const infra = vi.hoisted(() => ({ connection: vi.fn<Double>(), linkClient: vi.fn<Double>(), setClientSource: vi.fn<Double>(), sources: vi.fn<Double>(), syncNow: vi.fn<Double>() }));
const billing = vi.hoisted(() => ({ recloseMonth: vi.fn<Double>(), setClientPricing: vi.fn<Double>() }));
const models = vi.hoisted(() => ({ reconcileNow: vi.fn<Double>() }));
vi.mock("@/cores/infra", () => infra);
vi.mock("@/cores/models", () => models);
vi.mock("@/cores/billing", () => billing);
vi.mock("@/cores/clients", () => ({ getClient: async () => ({ id: "c" }) }));
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: { kind: "admin", userId: "u" } }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));
vi.mock("next/cache", () => ({ refresh: vi.fn<Double>() }));

import { spendAction } from "./spend-actions";

const form = (fields: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) for (const one of [value].flat()) data.append(name, one);
  return data;
};
const run = (fields: Record<string, string | string[]>) => spendAction("c", {}, form(fields));
const linked = { clientId: "c", kind: "railway", manualAmount: null, manualCurrency: null, links: [{ projectId: "p", serviceId: "" }] };

beforeEach(() => {
  vi.clearAllMocks();
  infra.sources.mockResolvedValue([linked]);
  infra.connection.mockResolvedValue({ connected: true });
});

describe("the client's infrastructure source", () => {
  it("does not switch away from linked projects without the confirmation", async () => {
    for (const kind of ["manual", "none"]) {
      const state = await run({ intent: "source", kind, manualAmount: "10", manualCurrency: "EUR" });
      expect(state.source?.errors.confirm).toBeDefined();
    }
    expect(infra.setClientSource).not.toHaveBeenCalled();
    await run({ intent: "source", kind: "manual", manualAmount: "10,50", manualCurrency: "EUR", confirmUnlink: "yes" });
    expect(infra.setClientSource).toHaveBeenCalledWith(expect.anything(), { clientId: "c", kind: "manual", manualAmount: "10.50", manualCurrency: "EUR" });
  });

  it("asks for the confirmation whatever the case the client's id arrives in", async () => {
    const state = await spendAction("C", {}, form({ intent: "source", kind: "manual", manualAmount: "10", manualCurrency: "EUR" }));
    expect(state.source?.errors.confirm).toBeDefined();
    expect(infra.setClientSource).not.toHaveBeenCalled();
  });

  it("refuses a kind it does not know, or none at all, without touching the links", async () => {
    const sent: Array<Record<string, string>> = [{}, { kind: "" }, { kind: "Manual" }];
    for (const fields of sent) {
      const state = await run({ intent: "source", confirmUnlink: "yes", ...fields });
      expect(state.notice?.tone).toBe("danger");
    }
    expect(infra.setClientSource).not.toHaveBeenCalled();
    expect(infra.linkClient).not.toHaveBeenCalled();
  });

  it("refuses Railway with nothing ticked, keeping the manual amount or the links the client has", async () => {
    const manual = { clientId: "c", kind: "manual", manualAmount: "40.00", manualCurrency: "EUR", links: [] };
    for (const current of [manual, linked]) {
      infra.sources.mockResolvedValue([current]);
      for (const links of [[], ["project:"]]) {
        const state = await run({ intent: "source", kind: "railway", links });
        expect(state.source).toMatchObject({ kind: "railway", errors: { links: "Marca al menos un proyecto o servicio, o elige «Ninguna» como fuente." } });
      }
    }
    expect(infra.setClientSource).not.toHaveBeenCalled();
    expect(infra.linkClient).not.toHaveBeenCalled();

    // Removing the source on purpose is still there, with its confirmation.
    expect((await run({ intent: "source", kind: "none", confirmUnlink: "yes" })).notice?.tone).toBe("success");
    expect(infra.linkClient).toHaveBeenCalledWith(expect.anything(), { clientId: "c", links: [] });
  });

  it("keeps the links while Railway is disconnected and its boxes are not on the screen", async () => {
    infra.connection.mockResolvedValue({ connected: false });
    await run({ intent: "source", kind: "railway" });
    expect(infra.linkClient).not.toHaveBeenCalled();
  });

  it("gives a manual client its amount back when the links are refused", async () => {
    infra.sources.mockResolvedValue([{ clientId: "c", kind: "manual", manualAmount: "12.00", manualCurrency: "USD", links: [] }]);
    infra.linkClient.mockRejectedValue(new InvalidInputError({ "links.0.projectId": "project_taken" }));
    const state = await run({ intent: "source", kind: "railway", links: "project:p" });
    expect(state.source?.errors.links).toBe("Ese proyecto ya está vinculado a otro cliente.");
    expect(infra.setClientSource).toHaveBeenLastCalledWith(expect.anything(), { clientId: "c", kind: "manual", manualAmount: "12.00", manualCurrency: "USD" });
  });
});

describe("the other Gasto commands", () => {
  it("asks for the client's reconciliation and Railway's sync, and says when there was nothing to ask for", async () => {
    models.reconcileNow.mockResolvedValue({ queued: true });
    expect((await run({ intent: "refresh" })).notice?.tone).toBe("success");
    expect(models.reconcileNow).toHaveBeenCalledWith(expect.anything(), { clientId: "c" });
    expect(infra.syncNow).toHaveBeenCalledTimes(1);

    infra.connection.mockResolvedValue({ connected: false });
    models.reconcileNow.mockResolvedValue({ queued: false });
    expect((await run({ intent: "refresh" })).notice?.text).toContain("No se ha añadido ninguna actualización");
    expect(infra.syncNow).toHaveBeenCalledTimes(1);

    models.reconcileNow.mockRejectedValue(new InvalidInputError({ clientId: "invalid" }));
    expect((await run({ intent: "refresh" })).notice).toMatchObject({ tone: "danger" });
  });

  it("saves an empty price field as the instance default", async () => {
    await run({ intent: "pricing", monthlyFee: " ", marginPct: "12,5" });
    expect(billing.setClientPricing).toHaveBeenCalledWith(expect.anything(), { clientId: "c", monthlyFee: null, marginPct: "12.5" });
  });

  it.each([
    ["infra_unpriced", "Falta un precio de Railway para algún día del mes, así que no se puede calcular. Revisa la tabla de precios de Ajustes · Railway."],
    ["infra_stale", "Railway no ha sincronizado el mes entero"],
    ["infra_uncovered", "Railway no ha leído ese mes desde su primer día"],
    ["not_billed", "Ese mes no se factura a este cliente"],
  ])("words why a month cannot be closed again: %s", async (code, text) => {
    billing.recloseMonth.mockRejectedValue(new ConflictError(code));
    const state = await run({ intent: "reclose", month: "2026-11" });
    expect(state.notice).toMatchObject({ tone: "danger", text: expect.stringContaining(text) });
  });

  it("tells a first close, of a month the job could not close, from a recomputed one", async () => {
    for (const [revision, text] of [
      [1, "Noviembre de 2026 cerrado: revisión 1."],
      [2, "Noviembre de 2026 recalculado: revisión 2."],
    ] as const) {
      billing.recloseMonth.mockResolvedValue({ status: "closed", revision });
      expect((await run({ intent: "reclose", month: "2026-11" })).notice).toEqual({ tone: "success", text });
    }
  });

  it("says when a month could not be closed again for lack of a rate", async () => {
    billing.recloseMonth.mockResolvedValue({ status: "no_rate" });
    const state = await run({ intent: "reclose", month: "2026-11" });
    expect(billing.recloseMonth).toHaveBeenCalledWith(expect.anything(), { clientId: "c", month: "2026-11-01" });
    expect(state.notice?.tone).toBe("danger");
    expect(state.notice?.text).toContain("noviembre de 2026");
  });
});
