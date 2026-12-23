import { afterEach, expect, it, vi } from "vitest";

import { dateTimeFormat } from "./_dates";

afterEach(() => vi.unstubAllEnvs());

it("writes the hour in UTC and says so, whatever the server's own time zone", () => {
  const at = new Date("2026-12-22T23:30:00Z");
  for (const zone of ["UTC", "Europe/Madrid"]) {
    vi.stubEnv("TZ", zone);
    expect(dateTimeFormat("es").format(at)).toBe("22 dic 2026, 23:30 UTC");
    expect(dateTimeFormat("es", "long").format(at)).toBe("22 de diciembre de 2026 a las 23:30 UTC");
    expect(dateTimeFormat("en").format(at)).toMatch(/^Dec 22, 2026, 11:30\sPM UTC$/);
  }
});
