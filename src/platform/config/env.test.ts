import { describe, expect, it } from "vitest";

import { InvalidEnvError, parseEnv } from "./env";

const valid = {
  DATABASE_URL: "postgres://bubblechat:bubblechat@db:5432/bubblechat",
  BUBBLECHAT_PUBLIC_URL: "https://chat.example.com/",
  BUBBLECHAT_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://chat.example.com",
  ADMIN_EMAIL: "admin@example.com",
  ADMIN_PASSWORD: "correct horse battery",
};

function issuesFor(overrides: Record<string, string | undefined>): string[] {
  try {
    parseEnv({ ...valid, ...overrides });
  } catch (error) {
    if (error instanceof InvalidEnvError) return error.issues;
    throw error;
  }
  return [];
}

describe("parseEnv", () => {
  it("accepts a complete configuration and normalises URLs", () => {
    const env = parseEnv(valid);
    expect(env.BUBBLECHAT_PUBLIC_URL).toBe("https://chat.example.com");
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
  });

  it("treats an empty optional OpenRouter key as absent", () => {
    expect(parseEnv({ ...valid, OPENROUTER_API_KEY: "" }).OPENROUTER_API_KEY).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_API_KEY: "sk-or-1" }).OPENROUTER_API_KEY).toBe("sk-or-1");
  });

  it("treats an empty OpenRouter management key as absent", () => {
    expect(parseEnv(valid).OPENROUTER_MANAGEMENT_KEY).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_MANAGEMENT_KEY: "" }).OPENROUTER_MANAGEMENT_KEY).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_MANAGEMENT_KEY: "sk-or-mgmt-1" }).OPENROUTER_MANAGEMENT_KEY).toBe("sk-or-mgmt-1");
  });

  it("accepts an OpenRouter workspace id, trimmed, and treats an empty one as absent", () => {
    expect(parseEnv(valid).OPENROUTER_WORKSPACE_ID).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_WORKSPACE_ID: "" }).OPENROUTER_WORKSPACE_ID).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_WORKSPACE_ID: " 7c1d2e3f-0a1b-4c5d-8e9f-0123456789ab " }).OPENROUTER_WORKSPACE_ID).toBe("7c1d2e3f-0a1b-4c5d-8e9f-0123456789ab");
    for (const bad of ["ws/../x", "..", "has space"]) expect(() => parseEnv({ ...valid, OPENROUTER_WORKSPACE_ID: bad })).toThrow("OPENROUTER_WORKSPACE_ID");
  });

  it("accepts an https OpenRouter base URL, or http only on the loopback", () => {
    expect(parseEnv(valid).OPENROUTER_BASE_URL).toBeUndefined();
    expect(parseEnv({ ...valid, OPENROUTER_BASE_URL: "" }).OPENROUTER_BASE_URL).toBeUndefined();
    for (const url of ["https://proxy.example.com/api/v1/", "http://localhost:8080/api/v1", "http://127.0.0.1:4010/v1", "http://[::1]:4010/v1"]) {
      expect(parseEnv({ ...valid, OPENROUTER_BASE_URL: url }).OPENROUTER_BASE_URL).toBe(url.replace(/\/$/, ""));
    }
  });

  it("accepts RAILWAY_API_URL under the same rules as the OpenRouter base URL", () => {
    expect(parseEnv(valid).RAILWAY_API_URL).toBeUndefined();
    expect(parseEnv({ ...valid, RAILWAY_API_URL: "" }).RAILWAY_API_URL).toBeUndefined();
    expect(parseEnv({ ...valid, RAILWAY_API_URL: "http://127.0.0.1:4010/graphql/" }).RAILWAY_API_URL).toBe("http://127.0.0.1:4010/graphql");
    for (const url of ["http://gateway.example.com/graphql", "https://user:pass@gateway.example.com/graphql", "https://gateway.example.com/graphql?a=1", "https://gateway.example.com/graphql#a"]) {
      expect(() => parseEnv({ ...valid, RAILWAY_API_URL: url })).toThrow(/^Invalid configuration:\n {2}- RAILWAY_API_URL: /);
    }
  });

  it("waits 120 s for the requests in progress on shutdown unless told otherwise", () => {
    expect(parseEnv(valid).BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS).toBe(120);
    expect(parseEnv({ ...valid, BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS: "" }).BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS).toBe(120);
    expect(parseEnv({ ...valid, BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS: "300" }).BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS).toBe(300);
    expect(parseEnv({ ...valid, BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS: "0" }).BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS).toBe(0);
  });

  it("sizes the app's connection pool with DATABASE_POOL_MAX: 10 by default, a whole number from 1 to 200", () => {
    expect(parseEnv(valid).DATABASE_POOL_MAX).toBe(10);
    expect(parseEnv({ ...valid, DATABASE_POOL_MAX: "" }).DATABASE_POOL_MAX).toBe(10);
    expect(parseEnv({ ...valid, DATABASE_POOL_MAX: "40" }).DATABASE_POOL_MAX).toBe(40);
    expect(parseEnv({ ...valid, DATABASE_POOL_MAX: "1" }).DATABASE_POOL_MAX).toBe(1);
    expect(parseEnv({ ...valid, DATABASE_POOL_MAX: "200" }).DATABASE_POOL_MAX).toBe(200);
    for (const bad of ["0", "201", "-1", "2.5", "many"]) expect(() => parseEnv({ ...valid, DATABASE_POOL_MAX: bad })).toThrow(/DATABASE_POOL_MAX/);
  });

  it("enables the worker unless BUBBLECHAT_WORKER_ENABLED turns it off", () => {
    expect(parseEnv(valid).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "" }).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "true" }).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "false" }).BUBBLECHAT_WORKER_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "0" }).BUBBLECHAT_WORKER_ENABLED).toBe(false);
  });

  it("names no client IP header and trusts no proxy by default", () => {
    expect(parseEnv(valid).BUBBLECHAT_CLIENT_IP_HEADER).toBeUndefined();
    expect(parseEnv({ ...valid, BUBBLECHAT_CLIENT_IP_HEADER: "" }).BUBBLECHAT_CLIENT_IP_HEADER).toBeUndefined();
    expect(parseEnv({ ...valid, BUBBLECHAT_CLIENT_IP_HEADER: "CF-Connecting-IP" }).BUBBLECHAT_CLIENT_IP_HEADER).toBe("cf-connecting-ip");
    expect(parseEnv(valid).BUBBLECHAT_TRUSTED_PROXIES).toEqual([]);
    expect(parseEnv({ ...valid, BUBBLECHAT_TRUSTED_PROXIES: " 172.16.0.0/12, 10.0.0.7,fd00::/8 " }).BUBBLECHAT_TRUSTED_PROXIES).toEqual([
      "172.16.0.0/12",
      "10.0.0.7",
      "fd00::/8",
    ]);
  });

  it("accepts plain http only on localhost", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
      expect(parseEnv({ ...valid, BUBBLECHAT_PUBLIC_URL: url, BETTER_AUTH_URL: url }).BUBBLECHAT_PUBLIC_URL).toBe(url);
    }
    expect(issuesFor({ BUBBLECHAT_PUBLIC_URL: "http://chat.example.com", BETTER_AUTH_URL: "http://chat.example.com" })).toEqual([
      "BUBBLECHAT_PUBLIC_URL: must use https outside localhost",
    ]);
  });

  it("requires the auth URL on the public origin", () => {
    expect(issuesFor({ BETTER_AUTH_URL: "https://auth.example.com" })).toEqual(["BETTER_AUTH_URL: must have the same origin as BUBBLECHAT_PUBLIC_URL"]);
    expect(issuesFor({ BETTER_AUTH_URL: "https://chat.example.com:8443" })).toHaveLength(1);
    expect(issuesFor({ BETTER_AUTH_URL: "https://chat.example.com/" })).toEqual([]);
  });

  it.each([
    ["BUBBLECHAT_TRUSTED_PROXIES", "10.0.0.0/33"],
    ["BUBBLECHAT_TRUSTED_PROXIES", "proxy.internal"],
    ["BUBBLECHAT_TRUSTED_PROXIES", "10.0.0.1/8/1"],
    ["ADMIN_PASSWORD", "x".repeat(129)],
    ["BUBBLECHAT_CLIENT_IP_HEADER", "x-real-ip: 1.2.3.4"],
    ["BUBBLECHAT_WORKER_ENABLED", "maybe"],
    ["BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS", "soon"],
    ["BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS", "-1"],
    ["BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS", "1.5"],
    ["BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS", "3601"],
    ["DATABASE_URL", undefined],
    ["DATABASE_URL", "mysql://db/bubblechat"],
    ["BUBBLECHAT_PUBLIC_URL", "chat.example.com"],
    ["BUBBLECHAT_PUBLIC_URL", "ftp://chat.example.com"],
    ["BUBBLECHAT_SECRET_KEY", Buffer.alloc(16).toString("base64")],
    ["BUBBLECHAT_SECRET_KEY", "not base64!"],
    ["BETTER_AUTH_SECRET", "short"],
    ["BETTER_AUTH_URL", undefined],
    ["ADMIN_EMAIL", "admin"],
    ["ADMIN_PASSWORD", "short"],
    ["OPENROUTER_BASE_URL", "http://proxy.example.com/api/v1"],
    ["OPENROUTER_BASE_URL", "http://10.0.0.5/api/v1"],
    ["OPENROUTER_BASE_URL", "https://user:pass@proxy.example.com/api/v1"],
    ["OPENROUTER_BASE_URL", "https://proxy.example.com/api/v1?key=1"],
    ["OPENROUTER_BASE_URL", "https://proxy.example.com/api/v1#v1"],
    ["OPENROUTER_BASE_URL", "ftp://proxy.example.com/api/v1"],
  ])("rejects %s = %s", (name, value) => {
    const issues = issuesFor({ [name]: value });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(new RegExp(`^${name}: `));
  });

  it("never echoes a rejected value in the error", () => {
    const secret = "sup3r-s3cret-but-too-short";
    expect(issuesFor({ BUBBLECHAT_SECRET_KEY: secret, ADMIN_PASSWORD: "tiny-pw" }).join("\n")).not.toMatch(
      /sup3r|tiny-pw/,
    );
  });
});