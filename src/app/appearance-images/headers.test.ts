import { describe, expect, it } from "vitest";

import { appearanceImageHeaders } from "./headers";

describe("appearanceImageHeaders", () => {
  it("lets the client's site embed the image, and keeps the logo's protections", () => {
    const headers = appearanceImageHeaders("image/webp", true);
    expect(headers["Cross-Origin-Resource-Policy"]).toBe("cross-origin");
    expect(headers["Content-Type"]).toBe("image/webp");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Security-Policy"]).toBe("default-src 'none'; sandbox");
  });

  it("caches for good only the URL of the current version", () => {
    expect(appearanceImageHeaders("image/png", true)["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(appearanceImageHeaders("image/png", false)["Cache-Control"]).toBe("public, max-age=60");
  });
});
