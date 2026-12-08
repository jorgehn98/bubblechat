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

  it("enables the worker unless BUBBLECHAT_WORKER_ENABLED turns it off", () => {
    expect(parseEnv(valid).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "" }).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "true" }).BUBBLECHAT_WORKER_ENABLED).toBe(true);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "false" }).BUBBLECHAT_WORKER_ENABLED).toBe(false);
    expect(parseEnv({ ...valid, BUBBLECHAT_WORKER_ENABLED: "0" }).BUBBLECHAT_WORKER_ENABLED).toBe(false);
  });

  it.each([
    ["BUBBLECHAT_WORKER_ENABLED", "maybe"],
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