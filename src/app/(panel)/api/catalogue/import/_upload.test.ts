import { describe, expect, it } from "vitest";

import { publicOrigin, uploadVerdict } from "./_upload";

const limits = { publicOrigin: "https://panel.example", maxBytes: 1000 };

describe("uploadVerdict", () => {
  it("lets through a post from the panel's own origin with a declared length within the limit", () => {
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "1000" }, limits)).toBe("ok");
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "0" }, limits)).toBe("ok");
  });

  it("refuses any other origin, a missing one and the opaque `null` before looking at the body", () => {
    for (const origin of ["https://evil.example", "http://panel.example", "https://panel.example:8443", "https://panel.example.evil.example", "null", null]) {
      expect(uploadVerdict({ origin, contentLength: "10" }, limits)).toBe("forbidden");
    }
  });

  it("refuses everything when the panel's origin is not known", () => {
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "10" }, { ...limits, publicOrigin: undefined })).toBe("forbidden");
  });

  it("asks for a declared length, and refuses a body over the limit without reading it", () => {
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: null }, limits)).toBe("length_required");
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "12abc" }, limits)).toBe("length_required");
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "-5" }, limits)).toBe("length_required");
    expect(uploadVerdict({ origin: "https://panel.example", contentLength: "1001" }, limits)).toBe("too_large");
  });

  it("checks the origin before the length", () => {
    expect(uploadVerdict({ origin: "https://evil.example", contentLength: null }, limits)).toBe("forbidden");
  });
});

describe("publicOrigin", () => {
  it("is the origin of the public URL, without its path", () => {
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: "https://panel.example/some/path" })).toBe("https://panel.example");
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: "http://localhost:3000" })).toBe("http://localhost:3000");
  });

  it("is unknown when the URL is missing or not one", () => {
    expect(publicOrigin({})).toBeUndefined();
    expect(publicOrigin({ BUBBLECHAT_PUBLIC_URL: "not a url" })).toBeUndefined();
  });
});
