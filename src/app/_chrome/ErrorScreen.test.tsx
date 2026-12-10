import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dictionary } from "@/platform/i18n";

import { digestOf, ErrorScreen } from "./ErrorScreen";

const texts = dictionary("es").errors.page;
const retry = () => {};

describe("ErrorScreen", () => {
  it("says what failed and gives the server log reference, never the exception's message", () => {
    const error = Object.assign(new Error('relation "cli_clients" does not exist at 10.0.0.5'), { digest: "3141592653" });
    const html = renderToStaticMarkup(<ErrorScreen texts={texts} error={error} retry={retry} />);
    expect(html).toContain(texts.title);
    expect(html).toContain("Referencia del error: 3141592653");
    expect(html).toContain(texts.retry);
    expect(html).not.toContain("cli_clients");
    expect(html).not.toContain("10.0.0.5");
  });

  it("reads the digest only when it is a string", () => {
    expect(digestOf({ digest: "abc" })).toBe("abc");
    expect(digestOf(new Error("x"))).toBeUndefined();
    expect(digestOf({ digest: 42 })).toBeUndefined();
    expect(digestOf("thrown string")).toBeUndefined();
  });
});
