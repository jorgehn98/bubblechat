import { describe, expect, it, vi } from "vitest";

import type { countRecentErrors } from "@/platform/events";

import { recentErrors, recentErrorsText } from "./_recent-errors";
import { ForbiddenError, type AdminScope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";

const admin: AdminScope = { kind: "admin", userId: "u0" };

describe("recentErrors", () => {
  it("returns the count as it is", async () => {
    expect(await recentErrors(admin, async () => ({ count: 3, more: false }))).toEqual({ count: 3, more: false });
  });

  it("refuses a client scope forced through the type, and does not count for it", async () => {
    const count = vi.fn<typeof countRecentErrors>(async () => ({ count: 3, more: false }));
    const client = { kind: "client", userId: "u1", clientId: "c1" } as unknown as AdminScope;
    await expect(recentErrors(client, count)).rejects.toThrow(ForbiddenError);
    expect(count).not.toHaveBeenCalled();
  });

  it("returns null, and logs only the error's code, when counting fails: the home still renders", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const failure = Object.assign(new Error("connection to 10.0.0.5 refused for user secret"), { code: "ECONNREFUSED" });
      expect(await recentErrors(admin, () => Promise.reject(failure))).toBeNull();
      expect(logged).toHaveBeenCalledWith("Counting recent errors failed: ECONNREFUSED");
    } finally {
      logged.mockRestore();
    }
  });
});

describe("recentErrorsText", () => {
  it("says N errors in the last 24 h, with the plural of the language, and more than N at the cap", () => {
    const es = dictionary("es").activity.finding;
    const en = dictionary("en").activity.finding;
    expect(recentErrorsText("es", es, { count: 1, more: false })).toBe("1 error en las últimas 24 h.");
    expect(recentErrorsText("es", es, { count: 12, more: false })).toBe("12 errores en las últimas 24 h.");
    expect(recentErrorsText("en", en, { count: 1, more: false })).toBe("1 error in the last 24 h.");
    expect(recentErrorsText("en", en, { count: 100, more: true })).toBe("More than 100 errors in the last 24 h.");
    expect(recentErrorsText("es", es, { count: 100, more: true })).toBe("Más de 100 errores en las últimas 24 h.");
  });
});