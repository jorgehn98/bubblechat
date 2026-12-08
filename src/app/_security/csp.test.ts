import { describe, expect, it } from "vitest";

import { buildPanelCsp } from "./csp";

const nonce = "bm9uY2Utb2YtdGVzdA==";

/** Splits a policy into directive name -> source list. */
function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name = "", ...sources] = part.trim().split(/\s+/);
      return [name, sources] as const;
    }),
  );
}

describe("buildPanelCsp", () => {
  const production = directives(buildPanelCsp(nonce, { dev: false, https: true }));

  it("only runs scripts that carry this request's nonce, so an injected inline script without it does not run", () => {
    // CSP3: an inline <script> runs only if script-src allows it through a nonce, a hash or
    // 'unsafe-inline'. Browsers ignore 'unsafe-inline' whenever a nonce or hash is present, and
    // here it is not even listed; 'strict-dynamic' also drops host and 'self' allowlists for
    // parser-inserted scripts, so only nonced scripts and what they load can run.
    expect(production.get("script-src")).toEqual(["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"]);
    expect(production.get("script-src")).not.toContain("'unsafe-inline'");
    expect(production.get("script-src")).not.toContain("'unsafe-eval'");
    // No fallback directive may reopen scripts: script-src-elem/attr would override script-src.
    expect(production.has("script-src-elem")).toBe(false);
    expect(production.has("script-src-attr")).toBe(false);
  });

  it("requires the nonce on <style> elements and allows only style attributes inline", () => {
    expect(production.get("style-src")).toEqual(["'self'", `'nonce-${nonce}'`]);
    expect(production.get("style-src-elem")).toEqual(["'self'", `'nonce-${nonce}'`]);
    expect(production.get("style-src-attr")).toEqual(["'unsafe-inline'"]);
  });

  it("blocks plugins, base rewriting and framing, and keeps everything else same-origin", () => {
    expect(production.get("default-src")).toEqual(["'self'"]);
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'none'"]);
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("form-action")).toEqual(["'self'"]);
    expect(production.get("connect-src")).toEqual(["'self'"]);
    expect(production.get("img-src")).toEqual(["'self'"]);
    expect(production.get("font-src")).toEqual(["'self'"]);
  });

  it("upgrades insecure requests only when the instance is served over https", () => {
    expect(production.has("upgrade-insecure-requests")).toBe(true);
    expect(directives(buildPanelCsp(nonce, { dev: false, https: false })).has("upgrade-insecure-requests")).toBe(false);
  });

  it("allows eval and inline styles in development only, for React debugging and hot reload", () => {
    const dev = directives(buildPanelCsp(nonce, { dev: true, https: false }));
    expect(dev.get("script-src")).toEqual(["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'unsafe-eval'"]);
    expect(dev.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(dev.get("style-src-elem")).toEqual(["'self'", "'unsafe-inline'"]);
  });
});