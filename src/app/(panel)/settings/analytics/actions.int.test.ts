import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { analyticsSettings, setAnalyticsSettings } from "@/cores/analytics";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { analyticsSettingsAction } from "./actions";

const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("../../_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
// The settings are one row of the run's database: left as a fresh instance has them.
afterAll(async () => {
  await setAnalyticsSettings(admin, { model: null, idleMinutes: 30, provider: null });
  await closeDb();
});

const save = (model: string, idleMinutes: string, provider = "", providerMode = "prefer") => {
  const data = new FormData();
  data.append("model", model);
  data.append("idleMinutes", idleMinutes);
  data.append("provider", provider);
  data.append("providerMode", providerMode);
  return analyticsSettingsAction({}, data);
};
const off = { provider: null, providerOnly: false };
const saved = { notice: { tone: "success", text: "Analytics settings saved." } };

describe("analyticsSettingsAction", () => {
  it("saves a pasted model and the minutes, refuses each bad field in place, and an empty model turns analytics off", async () => {
    expect(await save("  qwen/qwen4-35b-a3b  ", "45")).toEqual(saved);
    expect(await analyticsSettings(admin)).toEqual({ model: "qwen/qwen4-35b-a3b", idleMinutes: 45, ...off });

    expect(await save("not a model", "5")).toEqual({
      values: { model: "not a model", idleMinutes: "5", provider: "", providerMode: "prefer" },
      errors: { model: "Use an OpenRouter model id in the form provider/model.", idleMinutes: "At least 10 minutes." },
    });
    expect((await save("qwen/qwen4-35b-a3b:online", "241")).errors).toEqual({
      model: "The “:online” variant sends part of the conversation to a web search: remove it from the id.",
      idleMinutes: "At most 240 minutes (4 hours).",
    });
    expect((await save("", "")).errors).toEqual({ idleMinutes: "Enter a whole number of minutes between 10 and 240." });
    expect(await analyticsSettings(admin)).toEqual({ model: "qwen/qwen4-35b-a3b", idleMinutes: 45, ...off });

    expect(await save("  ", "45")).toEqual(saved);
    expect(await analyticsSettings(admin)).toEqual({ model: null, idleMinutes: 45, ...off });
  });

  it("saves the provider and how to use it, refuses a slug in place, and an empty field lets OpenRouter choose", async () => {
    expect(await save("qwen/qwen4-35b-a3b", "30", " DeepInfra ", "only")).toEqual(saved);
    expect(await analyticsSettings(admin)).toMatchObject({ provider: "deepinfra", providerOnly: true });

    expect(await save("qwen/qwen4-35b-a3b", "30", "deep infra", "only")).toEqual({
      values: { model: "qwen/qwen4-35b-a3b", idleMinutes: "30", provider: "deep infra", providerMode: "only" },
      errors: { provider: "Use an OpenRouter provider id as it gives it, in lowercase: for example deepinfra or deepinfra/fp4." },
    });

    expect(await save("qwen/qwen4-35b-a3b", "30", "", "only")).toEqual(saved);
    expect(await analyticsSettings(admin)).toMatchObject(off);
  });
});
