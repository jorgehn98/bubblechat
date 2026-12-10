import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getEnv, InvalidEnvError } from "@/platform/config/env";
import type * as Env from "@/platform/config/env";
import { closeDb, getDb } from "@/platform/db";
import type * as DbModule from "@/platform/db";
import { stopWorker } from "@/platform/jobs";
import type * as Jobs from "@/platform/jobs";

import { defineCommand } from "./_command";

vi.mock("@/platform/config/env", async (importOriginal) => ({ ...(await importOriginal<typeof Env>()), getEnv: vi.fn<typeof Env.getEnv>() }));
vi.mock("@/platform/jobs", async (importOriginal) => ({ ...(await importOriginal<typeof Jobs>()), stopWorker: vi.fn<typeof Jobs.stopWorker>() }));
vi.mock("@/platform/db", async (importOriginal) => ({ ...(await importOriginal<typeof DbModule>()), getDb: vi.fn<typeof DbModule.getDb>(), closeDb: vi.fn<typeof DbModule.closeDb>() }));

const connect = vi.fn<() => Promise<unknown>>();
const execute = vi.fn<() => Promise<boolean>>();
const run = defineCommand({ name: "probe", usage: "probe", options: {}, prepare: () => null, execute });
let err = "";

beforeEach(() => {
  err = "";
  vi.resetAllMocks();
  vi.mocked(getDb).mockReturnValue({ execute: connect } as unknown as ReturnType<typeof getDb>);
  vi.spyOn(console, "error").mockImplementation((...args) => void (err += `${args.join(" ")}\n`));
});
afterEach(() => vi.restoreAllMocks());

const failure = (code: string) => Object.assign(new Error("postgres://user:hunter2@db/app"), { code });

describe("the frame of a command", () => {
  it("exits 2 without running when the configuration is invalid", async () => {
    vi.mocked(getEnv).mockImplementation(() => {
      throw new InvalidEnvError(["DATABASE_URL: required"]);
    });
    expect(await run([])).toBe(2);
    expect(err).toContain("DATABASE_URL: required");
    expect(execute).not.toHaveBeenCalled();
  });

  it("exits 2 with the code alone when the database cannot be reached", async () => {
    connect.mockRejectedValue(failure("ECONNREFUSED"));
    expect(await run([])).toBe(2);
    expect(err).toBe("probe could not start: ECONNREFUSED\n");
    expect(execute).not.toHaveBeenCalled();
    expect(closeDb).toHaveBeenCalled();
  });

  it("exits 1 with the code alone when the work throws, and closes the database", async () => {
    execute.mockRejectedValue(failure("57014"));
    expect(await run([])).toBe(1);
    expect(err).toBe("probe failed: 57014\n");
    expect(closeDb).toHaveBeenCalled();
  });

  it("keeps the exit code of the work when closing the queue or the database fails, logging codes alone", async () => {
    execute.mockResolvedValue(true);
    vi.mocked(stopWorker).mockRejectedValue(failure("ECONNRESET"));
    vi.mocked(closeDb).mockRejectedValue(failure("57P01"));
    expect(await run([])).toBe(0);
    // The database is still closed after the queue failed to.
    expect(err).toBe("probe teardown failed: ECONNRESET\nprobe teardown failed: 57P01\n");
  });
});
