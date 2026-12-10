import { describe, expect, it } from "vitest";

import { logoHeaders } from "./headers";

describe("logoHeaders", () => {
  it("serves the stored type, never sniffed, sandboxed if opened as a document", () => {
    const headers = logoHeaders("image/png", true);
    expect(headers["Content-Type"]).toBe("image/png");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Content-Security-Policy"]).toBe("default-src 'none'; sandbox");
  });

  it("caches for good only the URL of the current version", () => {
    expect(logoHeaders("image/webp", true)["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(logoHeaders("image/webp", false)["Cache-Control"]).toBe("public, max-age=60");
  });
});