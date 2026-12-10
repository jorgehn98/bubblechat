import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { queueErrorLog } from "./queue-errors";

// The shape pg-boss emits for a worker's failed fetch: a plain object, the queue appended to the message.
const emitted = (message: string, code?: string) => ({ message: `${message} (Queue: knowledge.ingest, Worker: 8a954dc2)`, ...(code ? { code } : {}) });

let lines: unknown[];
beforeEach(() => {
  vi.useFakeTimers();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  lines = [];
  logged.mockImplementation((line) => void lines.push(line));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the log of the job queue's errors", () => {
  it("names the errors node-postgres reports with no code, and keeps the code of those that have one", () => {
    const log = queueErrorLog();
    log(emitted("Connection terminated due to connection timeout"));
    log(emitted("Connection terminated unexpectedly"));
    log(emitted("connect ECONNREFUSED 127.0.0.1:5432", "ECONNREFUSED"));
    log(emitted("terminating connection due to administrator command", "57P01"));
    log(emitted("something else about ana@example.test"));
    expect(lines).toEqual([
      "Job queue error: CONNECT_TIMEOUT",
      "Job queue error: CONNECTION_TERMINATED",
      "Job queue error: ECONNREFUSED",
      "Job queue error: 57P01",
      "Job queue error: unknown",
    ]);
  });

  it("writes a code once a minute however often it repeats, and says how many it left out", () => {
    const log = queueErrorLog();
    for (let i = 0; i < 100; i++) {
      log(emitted("timeout exceeded when trying to connect"));
      vi.advanceTimersByTime(500);
    }
    // Another code is not held back by the first.
    log(emitted("connect ECONNREFUSED", "ECONNREFUSED"));
    vi.advanceTimersByTime(10_000);
    log(new Error("timeout exceeded when trying to connect"));
    expect(lines).toEqual([
      "Job queue error: CONNECT_TIMEOUT",
      "Job queue error: ECONNREFUSED",
      "Job queue error: CONNECT_TIMEOUT (99 more since the last line)",
    ]);
  });
});
