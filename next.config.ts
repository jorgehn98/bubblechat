import type { NextConfig } from "next";

import packageJson from "./package.json" with { type: "json" };

// Baseline headers for every response. The panel's nonce-based CSP is added
// per request by the proxy in a later stage; it cannot be static.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  // next dev would otherwise write and keep rewriting an AGENTS.md at the repository root.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The extraction child is looked up under src/ in a checkout (childScript in knowledge/internal/extract/run.ts), a
  // path the file tracer follows and copies into the standalone output. The image runs the bundle in cli/ instead.
  outputFileTracingExcludes: { "*": ["./src/cores/knowledge/internal/extract/child.ts"] },
  // Shown on /source.
  env: { BUBBLECHAT_VERSION: packageJson.version },
  // Browsers ask for it on their own, whatever icons the page declares.
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/brand/favicon-32.svg" }];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Conversation text, and the questions drawn from it, is personal data. The proxy also sets this, but it skips
      // prefetches. Rules for the same header override each other in order, so this one comes last.
      ...["/conversations", "/conversations/:path*", "/unanswered"].map((source) => ({
        source,
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      })),
    ];
  },
};

export default nextConfig;