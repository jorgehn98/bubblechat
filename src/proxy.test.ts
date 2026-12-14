import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { config, proxy } from "./proxy";

const origin = "http://localhost:3000";
const session = { cookie: "bubblechat.session_token=opaque.signed" };

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  // Concatenate: new URL("//evil.com", origin) would resolve to another host.
  return new NextRequest(origin + path, { headers });
}

function nonceOf(csp: string | null): string | undefined {
  return csp?.match(/'nonce-([^']+)'/)?.[1];
}

/** Path and query of the redirect target, or null when the proxy lets the request through. */
function redirectTarget(response: Response): string | null {
  const location = response.headers.get("location");
  if (!location) return null;
  const url = new URL(location);
  return url.pathname + url.search;
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "http://localhost:3000");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const imgSrc = (path: string) => /img-src [^;]*/.exec(proxy(request(path, session)).headers.get("content-security-policy") ?? "")?.[0];

describe("proxy", () => {
  it("sends a panel request without a session cookie to the login page, remembering where it was going", () => {
    const response = proxy(request("/clients?page=2"));
    expect(response.status).toBe(307);
    expect(redirectTarget(response)).toBe("/login?next=%2Fclients%3Fpage%3D2");
  });

  // The URL parser turns "/\evil.com" into "//evil.com" as well.
  it.each(["//evil.com", "/\\evil.com", "//evil.com/clients?x=1"])(
    "drops a return path that could leave the instance: %s",
    (path) => {
      const response = proxy(request(path));
      expect(response.status).toBe(307);
      expect(redirectTarget(response)).toBe("/login");
    },
  );

  it.each(["/login", "/source", "/login?next=%2Fclients"])("lets %s through without a session", (path) => {
    expect(redirectTarget(proxy(request(path)))).toBeNull();
  });

  it.each(["/dev", "/dev/ui", "/dev/ui/templates/login?lang=en"])("answers %s with a 404 in production, session or not", (path) => {
    for (const response of [proxy(request(path)), proxy(request(path, session))]) {
      expect(response.status).toBe(404);
      expect(response.headers.get("content-security-policy")).toContain("default-src 'self'");
    }
  });

  it("leaves the gallery to development and keeps /devices-like paths as panel paths", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(redirectTarget(proxy(request("/dev/ui", session)))).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    expect(proxy(request("/devices")).status).toBe(307);
  });

  it("lets a request with a session cookie through, including the __Secure- form used over https", () => {
    expect(redirectTarget(proxy(request("/clients", session)))).toBeNull();
    expect(redirectTarget(proxy(request("/clients", { cookie: "__Secure-bubblechat.session_token=x" })))).toBeNull();
    // Another app's Better Auth cookie on the same host does not count.
    expect(proxy(request("/clients", { cookie: "better-auth.session_token=x" })).status).toBe(307);
  });

  it("puts the panel CSP and noindex on every response, redirects included", () => {
    for (const response of [proxy(request("/clients")), proxy(request("/login")), proxy(request("/", session))]) {
      expect(response.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });

  it("keeps conversation, unanswered-question, contact and privacy pages out of caches and out of referrers, on any answer", () => {
    for (const path of [
      "/conversations",
      "/conversations?bot=b1",
      "/conversations/2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11",
      "/unanswered",
      "/unanswered?bot=b1&month=2026-11",
      "/knowledge?bot=b1&question=2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11&n=0",
      "/contacts",
      "/contacts?delivery=failed",
      "/contacts/export?bot=b1",
      "/contacts/2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11",
      "/bots/b1/contacts",
      "/privacy",
      "/privacy/export",
      "/activity",
      "/activity?tab=changes&actor=2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11",
    ]) {
      for (const response of [proxy(request(path)), proxy(request(path, session))]) {
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      }
    }
    // Only that path: the rest of the panel and look-alike prefixes are left to Next.
    for (const path of ["/clients", "/conversationsx", "/contactsx", "/privacyx", "/activityx", "/unansweredx", "/knowledge?bot=b1", "/knowledge/catalogue?bot=b1&question=x", "/bots/b1", "/bots/b1/contact-form", "/login"]) {
      expect(proxy(request(path, session)).headers.get("cache-control")).toBeNull();
    }
  });

  it("lets pictures of other https sites load only on the «Probar» page, where the real widget runs", () => {
    expect(imgSrc("/bots/b1/appearances/a1/try")).toBe("img-src 'self' https:");
    for (const path of ["/bots/b1/appearances/a1", "/bots/b1/appearances/a1/try/x", "/bots/b1/try", "/conversations/c1", "/login"]) expect(imgSrc(path)).toBe("img-src 'self'");
  });

  it("uses a fresh nonce per request and hands the same one to the render", () => {
    const first = proxy(request("/clients", session));
    const second = proxy(request("/clients", session));
    const nonce = nonceOf(first.headers.get("content-security-policy"));

    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/); // 16 random bytes
    expect(nonceOf(second.headers.get("content-security-policy"))).not.toBe(nonce);
    // NextResponse.next({ request: { headers } }) forwards each overridden request header
    // as x-middleware-request-<name>; Next applies them to the request the page renders.
    expect(first.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
    // And the requested path, which requireScope sends an expired session back to; the client's own value is replaced.
    const spoofed = proxy(request("/clients?status=all", { ...session, "x-bubblechat-path": "/settings" }));
    expect(spoofed.headers.get("x-middleware-request-x-bubblechat-path")).toBe("/clients?status=all");
    expect(first.headers.get("x-middleware-request-content-security-policy")).toBe(
      first.headers.get("content-security-policy"),
    );
  });

  it("redirects to the public origin, whatever Host the request names", () => {
    vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "https://chat.example.com");
    const spoofed = new NextRequest("http://evil.example/clients", { headers: { host: "evil.example" } });
    expect(proxy(spoofed).headers.get("location")).toBe("https://chat.example.com/login?next=%2Fclients");
  });

  it("falls back to the request URL when the public URL is not configured", () => {
    vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "");
    expect(proxy(request("/clients")).headers.get("location")).toBe("http://localhost:3000/login?next=%2Fclients");
  });

  it("sends HSTS only when the public URL is https", () => {
    expect(proxy(request("/login")).headers.get("strict-transport-security")).toBeNull();
    vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "https://chat.example.com");
    for (const response of [proxy(request("/login")), proxy(request("/clients"))]) {
      expect(response.headers.get("strict-transport-security")).toBe("max-age=31536000");
    }
  });

  it("follows the environment: eval in development, upgrade-insecure-requests behind https", () => {
    const local = proxy(request("/login")).headers.get("content-security-policy");
    expect(local).not.toContain("unsafe-eval");
    expect(local).not.toContain("upgrade-insecure-requests");

    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("BUBBLECHAT_PUBLIC_URL", "https://chat.example.com");
    const dev = proxy(request("/login")).headers.get("content-security-policy");
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain("upgrade-insecure-requests");
  });
});

function matches(url: string, headers?: Record<string, string>): boolean {
  return unstable_doesMiddlewareMatch({ config, url, headers });
}

describe("proxy matcher", () => {
  // The last five only share a prefix with an excluded path.
  it.each(["/", "/clients", "/clients/abc?tab=users", "/login", "/source", "/healthzz", "/widget.json", "/brandnew", "/apis", "/appearance-imagesx"])(
    "runs on the panel page %s",
    (url) => {
      expect(matches(url)).toBe(true);
    },
  );

  // The API, framework and public assets, the health check, the widget, the logo route and the appearance images.
  it.each([
    "/api/auth/sign-in/email",
    "/api/widget/abc/chat",
    "/_next/static/chunks/x.js",
    "/_next/image?url=%2Fbrand%2Fx.svg&w=64&q=75",
    "/widget.js",
    "/healthz",
    "/brand/bubblechat-mark.svg",
    "/branding/logo",
    "/appearance-images/0b1f6f1e-5d56-4c1c-9a53-1c5f2f6a9a10/logo?v=2",
    "/favicon.ico",
  ])("skips %s", (url) => {
    expect(matches(url)).toBe(false);
  });

  it("skips router prefetches", () => {
    expect(matches("/clients", { "next-router-prefetch": "1" })).toBe(false);
    expect(matches("/clients", { purpose: "prefetch" })).toBe(false);
  });
});