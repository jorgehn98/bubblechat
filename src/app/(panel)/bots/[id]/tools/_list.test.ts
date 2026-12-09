import { describe, expect, it } from "vitest";

import type { HttpToolSummary } from "@/cores/tools";
import { dictionary } from "@/platform/i18n";

import { webhookRows } from "./_list";

const summary = (over: Partial<HttpToolSummary>): HttpToolSummary => ({
  kind: "http",
  id: "t1",
  name: "check_stock",
  description: "d",
  method: "POST",
  host: "hooks.example.com:8443",
  enabled: true,
  lastErrorCode: null,
  lastErrorAt: null,
  updatedAt: new Date("2026-12-01T10:00:00Z"),
  ...over,
});

describe("webhookRows", () => {
  const m = dictionary("en");
  const rows = (tools: HttpToolSummary[]) => webhookRows(m, "en", "bot1", tools);

  it("shows method and host, links to the editor and says active, off or with error", () => {
    const failed = { lastErrorCode: "http_502", lastErrorAt: new Date("2026-12-02T09:30:00Z") };
    const [active, off, error, offWithError] = rows([
      summary({}),
      summary({ id: "t2", enabled: false }),
      summary({ id: "t3", ...failed }),
      summary({ id: "t4", enabled: false, ...failed }),
    ]);

    expect(active).toMatchObject({ summary: "POST · hooks.example.com:8443", href: "/bots/bot1/tools/t1", state: "active", error: undefined });
    expect(off?.state).toBe("off");
    expect(error?.state).toBe("error");
    expect(error?.error).toMatch(/^Last error \(Dec 2, 2026[^)]*\): The server answered with status 502\.$/);
    // An off tool is off, and still says what failed last.
    expect(offWithError).toMatchObject({ state: "off", error: expect.stringContaining("status 502") });
  });
});
