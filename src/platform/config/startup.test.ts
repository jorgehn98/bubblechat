import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as DbModule from "@/platform/db";
import type * as HttpModule from "@/platform/http";
import type * as JobsModule from "@/platform/jobs";

const db = vi.hoisted(() => ({
  runMigrations: vi.fn<typeof DbModule.runMigrations>(),
  getDb: vi.fn<typeof DbModule.getDb>(),
}));
const jobs = vi.hoisted(() => ({
  registerJob: vi.fn<typeof JobsModule.registerJob>(),
  startSender: vi.fn<typeof JobsModule.startSender>(),
  startWorker: vi.fn<typeof JobsModule.startWorker>(),
  stopFetching: vi.fn<typeof JobsModule.stopFetching>(),
  stopWorker: vi.fn<typeof JobsModule.stopWorker>(),
}));

const http = vi.hoisted(() => ({
  closeStalledConnections: vi.fn<() => void>(),
  endDrain: vi.fn<() => void>(),
  closeAllConnections: vi.fn<() => void>(),
}));

vi.mock("@/platform/http", async (importOriginal) => ({ ...(await importOriginal<typeof HttpModule>()), ...http }));
vi.mock("@/platform/db", async (importOriginal) => ({ ...(await importOriginal<typeof DbModule>()), ...db }));
vi.mock("@/platform/jobs", () => jobs);

const validEnv = {
  DATABASE_URL: "postgres://bubblechat:pw-in-url@db:5432/bubblechat",
  BUBBLECHAT_PUBLIC_URL: "https://chat.example.com",
  BUBBLECHAT_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://chat.example.com",
  ADMIN_EMAIL: "admin@example.com",
  ADMIN_PASSWORD: "correct horse battery",
};

let exit: ReturnType<typeof vi.spyOn>;
let logged: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  for (const [name, value] of Object.entries(validEnv)) vi.stubEnv(name, value);
  exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(process, "once").mockImplementation(() => process);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

// getEnv caches the parsed configuration, so every case runs on a fresh module.
async function freshStart(): Promise<void> {
  vi.resetModules();
  const fresh = await import("./startup");
  await fresh.startNodeServer();
}

describe("startNodeServer", () => {
  it("exits 1 when migrations fail, logging the stage and code but not the message", async () => {
    db.runMigrations.mockRejectedValue(
      Object.assign(new Error("Failed query: params: ana@example.com"), { cause: { code: "3D000" } }),
    );
    await freshStart();
    expect(exit).toHaveBeenCalledWith(1);
    expect(logged).toHaveBeenCalledWith("Startup failed during migrations: 3D000");
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/ana@example|pw-in-url/);
    expect(jobs.startWorker).not.toHaveBeenCalled();
  });

  it("exits 1 when another session keeps a table locked, saying what to do", async () => {
    vi.resetModules();
    const { MigrationBlockedError } = await import("@/platform/db");
    db.runMigrations.mockRejectedValue(new MigrationBlockedError(90_000, { cause: { code: "55P03" } }));
    await (await import("./startup")).startNodeServer();
    expect(exit).toHaveBeenCalledWith(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("another database session");
    expect(jobs.startWorker).not.toHaveBeenCalled();
  });

  it("exits 1 when the job queue fails to start", async () => {
    jobs.startWorker.mockRejectedValue(new Error("password authentication failed for pw-in-url"));
    await freshStart();
    expect(exit).toHaveBeenCalledWith(1);
    expect(logged).toHaveBeenCalledWith("Startup failed during job queue: Error");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("pw-in-url");
  });

  it("exits 1 on an invalid configuration without touching the database", async () => {
    vi.stubEnv("ADMIN_PASSWORD", "short");
    await freshStart();
    expect(exit).toHaveBeenCalledWith(1);
    expect(db.runMigrations).not.toHaveBeenCalled();
  });

  it("refuses to start in production when nothing makes the client IP trustworthy", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await freshStart();
    expect(exit).toHaveBeenCalledWith(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain("client IP preload is not loaded");
    expect(db.runMigrations).not.toHaveBeenCalled();
  });

  it("starts in production with the client IP preload, or with a proxy-set header", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("BUBBLECHAT_CLIENT_IP_HEADER", "cf-connecting-ip");
    await freshStart();
    expect(exit).not.toHaveBeenCalled();

    vi.stubEnv("BUBBLECHAT_CLIENT_IP_HEADER", "");
    vi.resetModules();
    (await import("@/platform/http")).installClientIpChannel();
    await (await import("./startup")).startNodeServer();
    expect(exit).not.toHaveBeenCalled();
  });

  it("starts the worker with the log purge when enabled", async () => {
    await freshStart();
    expect(exit).not.toHaveBeenCalled();
    expect(jobs.registerJob).toHaveBeenCalledWith("platform.purge-logs", expect.any(Function), { cron: "17 3 * * *" });
    expect(jobs.startWorker).toHaveBeenCalledOnce();
    expect(jobs.startSender).not.toHaveBeenCalled();
  });

  it("on SIGTERM stops taking jobs but leaves the queue open for the requests still being answered", async () => {
    jobs.stopFetching.mockResolvedValue();
    await freshStart();
    const [, onSigterm] = vi.mocked(process.once).mock.calls.find(([signal]) => signal === "SIGTERM") ?? [];
    (onSigterm as () => void)();
    expect(jobs.stopFetching).toHaveBeenCalledOnce();
    expect(jobs.stopWorker).not.toHaveBeenCalled();
  });

  it("on SIGTERM cuts what will not be answered after 10 s, fires the drain signal after the drain time and closes it after 5 s more", async () => {
    vi.useFakeTimers();
    try {
      vi.stubEnv("BUBBLECHAT_SHUTDOWN_DRAIN_SECONDS", "60");
      jobs.stopFetching.mockResolvedValue();
      await freshStart();
      const [, onSigterm] = vi.mocked(process.once).mock.calls.find(([signal]) => signal === "SIGTERM") ?? [];
      (onSigterm as () => void)();
      vi.advanceTimersByTime(9_999);
      expect(http.closeStalledConnections).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(http.closeStalledConnections).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(49_999);
      expect(http.endDrain).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(http.endDrain).toHaveBeenCalledOnce();
      expect(http.closeAllConnections).not.toHaveBeenCalled();
      vi.advanceTimersByTime(5_000);
      expect(http.closeAllConnections).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("only queues jobs when the worker is disabled: no purge, no worker", async () => {
    vi.stubEnv("BUBBLECHAT_WORKER_ENABLED", "false");
    await freshStart();
    expect(exit).not.toHaveBeenCalled();
    expect(jobs.startSender).toHaveBeenCalledOnce();
    expect(jobs.startWorker).not.toHaveBeenCalled();
    expect(jobs.registerJob).not.toHaveBeenCalled();
  });
});