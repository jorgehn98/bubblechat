import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { breakdown, ClientMonth } from "@/cores/billing";

const read = vi.hoisted(() => vi.fn<typeof breakdown>());
vi.mock("@/cores/billing", () => ({ breakdown: read }));

import { unclosedMonth } from "./_unclosed";

const scope = { kind: "admin" as const, userId: "admin" };
const months = (...statuses: ClientMonth["status"][]) => ({ clients: statuses.map((status) => ({ status })) }) as Awaited<ReturnType<typeof breakdown>>;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-02T10:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

describe("the unclosed month of Settings · Billing", () => {
  it("is the month before while any client has it open", async () => {
    read.mockResolvedValue(months("closed", "provisional"));
    expect(await unclosedMonth(scope)).toBe("2026-12-01");
    expect(read).toHaveBeenLastCalledWith(scope, { month: "2026-12-01" });
  });

  it("is nothing once every client has it closed, or when it cannot be read", async () => {
    read.mockResolvedValue(months("closed", "closed"));
    expect(await unclosedMonth(scope)).toBeNull();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    read.mockRejectedValue(new Error("no database"));
    expect(await unclosedMonth(scope)).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
