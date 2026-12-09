import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getDefaultBranding } from "@/cores/appearances";
import { closeDb, runMigrations } from "@/platform/db";
import type { Scope } from "@/platform/domain";

import { brandingAction } from "./actions";

const admin: Scope = { kind: "admin", userId: randomUUID() };
vi.mock("../_auth/access", () => ({ requireAdmin: async () => ({ scope: admin }) }));
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));
vi.mock("next/cache", () => ({ refresh: () => {} }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const form = (name: string, url: string) => {
  const data = new FormData();
  data.append("name", name);
  data.append("url", url);
  return data;
};

describe("brandingAction", () => {
  it("saves the default Powered by as a pair, refuses half of it under the field that is missing, and restores with both empty", async () => {
    try {
      expect(await brandingAction({}, form("Studio", "https://studio.example"))).toEqual({ notice: "Signature saved." });
      expect(await getDefaultBranding(admin)).toEqual({ name: "Studio", url: "https://studio.example/" });

      const half = await brandingAction({}, form("Other", ""));
      expect(half).toEqual({
        values: { name: "Other", url: "" },
        errors: { url: "Write the signature's link." },
        formError: undefined,
      });
      expect((await brandingAction({}, form("", "https://x.example"))).errors).toEqual({ name: "Write the signature's name." });
      expect(await getDefaultBranding(admin)).toEqual({ name: "Studio", url: "https://studio.example/" });
    } finally {
      expect(await brandingAction({}, form("", ""))).toEqual({ notice: "Signature saved." });
    }
    expect(await getDefaultBranding(admin)).toEqual({ name: "BubbleChat", url: "https://github.com/jorgehn98/bubblechat" });
  });
});
