import { describe, expect, it } from "vitest";

import type { BotModelMetrics } from "@/cores/models";
import { dictionary } from "@/platform/i18n";

import { modelMetricsBreakdown } from "./_model-metrics";

const stats = (over: Partial<{ calls: number; failed: number; durationSamples: number; firstTokenSamples: number; meanDurationMs: number | null; maxDurationMs: number | null; meanFirstTokenMs: number | null; tokensPerSecond: number | null; costUsd: string | null; costPerCallUsd: string | null; costComplete: boolean }> = {}) => ({
  calls: 2,
  failed: 1,
  durationSamples: 1,
  firstTokenSamples: 1,
  meanDurationMs: 850,
  maxDurationMs: 1200,
  meanFirstTokenMs: 200,
  tokensPerSecond: 25.5,
  costUsd: "0.003",
  costPerCallUsd: "0.0015",
  costComplete: false,
  ...over,
});

const read: BotModelMetrics = {
  month: "2026-11-01",
  totals: stats({ calls: 3, failed: 1, durationSamples: 2, costPerCallUsd: "0.001" }),
  byModel: [
    { model: "openai/gpt-x", ...stats() },
    {
      model: "qwen/qwen3-embedding-8b",
      ...stats({
        calls: 1,
        failed: 0,
        durationSamples: 0,
        firstTokenSamples: 0,
        meanDurationMs: null,
        maxDurationMs: null,
        meanFirstTokenMs: null,
        tokensPerSecond: null,
        costUsd: null,
        costPerCallUsd: null,
        costComplete: false,
      }),
    },
  ],
};

describe("the admin's model metrics block", () => {
  it("formats every figure in the panel language, with missing values left to the table", () => {
    const view = modelMetricsBreakdown("es", dictionary("es"), read, "/bots/b1?month=2026-11");
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.rows[0]).toMatchObject({ model: "openai/gpt-x", calls: "2" });
    expect(view.rows[0]?.errors?.replaceAll("\u00a0", " ")).toBe("50 %");
    expect(view.rows[0]?.meanLatency).toBe("850 ms");
    expect(view.rows[0]?.maxLatency).toBe("1200 ms");
    expect(view.rows[0]?.firstToken).toBe("200 ms");
    expect(view.rows[0]?.tokensPerSecond).toBe("25,5");
    expect(view.rows[0]?.costPerCall?.replaceAll("\u00a0", " ")).toContain("≥");
    expect(view.rows[0]?.costPerCall?.replaceAll("\u00a0", " ")).toContain("0,0015");
    expect(view.rows[1]).toMatchObject({
      model: "qwen/qwen3-embedding-8b",
      calls: "1",
      meanLatency: null,
      maxLatency: null,
      firstToken: null,
      tokensPerSecond: null,
      costPerCall: null,
    });
    expect(view.rows[1]?.errors?.replaceAll("\u00a0", " ")).toBe("0 %");
    expect(view.total).toMatchObject({ model: "Total", calls: "3" });
    expect(view.note).toContain("Tiempos medidos en 2 de 3 llamadas y primer token en 1; el primer token solo existe en pasos de chat en streaming con texto.");
  });

  it("shows a real error rate below one tenth of a percent instead of 0 %", () => {
    const tiny: BotModelMetrics = {
      month: "2026-11-01",
      totals: stats({ calls: 5_000, failed: 1, costPerCallUsd: null }),
      byModel: [{ model: "openai/gpt-x", ...stats({ calls: 5_000, failed: 1, costPerCallUsd: null }) }],
    };
    const es = modelMetricsBreakdown("es", dictionary("es"), tiny, "/bots/b1?month=2026-11");
    const en = modelMetricsBreakdown("en", dictionary("en"), tiny, "/bots/b1?month=2026-11");
    if (es.state !== "ready" || en.state !== "ready") throw new Error("not ready");
    expect(es.rows[0]?.errors?.replaceAll("\u00a0", " ")).toBe("< 0,1 %");
    expect(en.rows[0]?.errors).toBe("< 0.1%");
  });

  it("says it failed with a retry of the same month", () => {
    expect(modelMetricsBreakdown("es", dictionary("es"), null, "/bots/b1?month=2026-11")).toMatchObject({
      state: "error",
      retryHref: "/bots/b1?month=2026-11",
      texts: { error: "No se han podido leer las métricas de modelo.", retry: "Reintentar" },
    });
  });

  it("renders an empty month without inventing zeroes for absent figures", () => {
    const empty = { month: "2026-11-01", totals: stats({ calls: 0, failed: 0, durationSamples: 0, firstTokenSamples: 0, meanDurationMs: null, maxDurationMs: null, meanFirstTokenMs: null, tokensPerSecond: null, costUsd: null, costPerCallUsd: null, costComplete: true }), byModel: [] };
    const view = modelMetricsBreakdown("es", dictionary("es"), empty, "/bots/b1?month=2026-11");
    expect(view).toMatchObject({ state: "ready", rows: [], total: { calls: "0" }, texts: { empty: "Todavía no hay llamadas al modelo en este mes." } });
    if (view.state !== "ready") throw new Error(view.state);
    expect(view.note).toBe("");
  });
});
