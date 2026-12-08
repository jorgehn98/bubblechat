import { describe, expect, it } from "vitest";
import { coatAccent, httpsUrl, imageUrl } from "./appearance";

describe("coatAccent", () => {
  it("accepts only a 6-digit hex color", () => {
    expect(coatAccent("#0a7d4f")).toBe("#0a7d4f");
    expect(coatAccent("#0A7D4F")).toBe("#0A7D4F");
  });

  it.each(["#0a7d4f;background:url(x)", "#abc", "red", "", "#0a7d4f ", "oklch(0.5 0.1 200)"])(
    "treats %j as neutral",
    (accent) => {
      expect(coatAccent(accent)).toBeUndefined();
    },
  );
});

describe("httpsUrl", () => {
  it("keeps absolute https links", () => {
    expect(httpsUrl("https://acme.example/privacidad")).toBe("https://acme.example/privacidad");
  });

  it.each(["http://acme.example", "javascript:alert(1)", "/privacidad", "https://bank.example@evil.co/", "https://u:p@evil.co"])(
    "rejects %j",
    (url) => {
      expect(httpsUrl(url)).toBeUndefined();
    },
  );
});

describe("imageUrl", () => {
  const api = "http://127.0.0.1:5181";

  it("accepts https and the instance's own origin", () => {
    expect(imageUrl("https://cdn.example/logo.png", api)).toBe("https://cdn.example/logo.png");
    expect(imageUrl("/uploads/logo.png", api)).toBe("http://127.0.0.1:5181/uploads/logo.png");
  });

  it.each(["http://cdn.example/logo.png", "data:image/png;base64,AAAA", "https://u:p@cdn.example/logo.png"])(
    "rejects %j",
    (url) => {
      expect(imageUrl(url, api)).toBeUndefined();
    },
  );
});
