import { describe, expect, it } from "vitest";

import { activityHref, filterValues, rangeOf, readQuery } from "./_query";

const UUID = "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c";

describe("readQuery", () => {
  it("reads the events tab by default, with its filters", () => {
    expect(readQuery({ level: "error", client: UUID, core: "knowledge", from: "2026-11-01", to: "2026-11-30", cursor: "abc" })).toEqual({
      tab: "events",
      level: "error",
      client: UUID,
      core: "knowledge",
      from: "2026-11-01",
      to: "2026-11-30",
      cursor: "abc",
    });
  });

  it("reads the changes tab with its own filters and ignores the events' ones", () => {
    expect(readQuery({ tab: "changes", actorType: "system", actor: "leads", subjectType: "bot", level: "error", core: "knowledge" })).toEqual({
      tab: "changes",
      actorType: "system",
      actor: "leads",
      subjectType: "bot",
    });
  });

  it("drops what is not valid and never echoes it", () => {
    const query = readQuery({
      tab: "other",
      level: "fatal",
      core: "constructor",
      client: "has spaces",
      from: "2026-02-30",
      to: "tomorrow",
      cursor: "",
    });
    expect(query).toEqual({ tab: "events" });
    expect(readQuery({ tab: "changes", actorType: "root", actor: "a b", subjectType: "__proto__" })).toEqual({ tab: "changes" });
    expect(readQuery({ core: "unknown_core" })).toEqual({ tab: "events" });
  });

  it("takes the first value of a repeated parameter and cuts a long cursor", () => {
    expect(readQuery({ level: ["warn", "error"] }).level).toBe("warn");
    expect(readQuery({ cursor: "x".repeat(600) }).cursor).toHaveLength(512);
  });
});

describe("activityHref and filterValues", () => {
  it("leaves the default tab and empty values out of the URL", () => {
    expect(activityHref({ tab: "events" })).toBe("/activity");
    expect(activityHref({ tab: "changes" })).toBe("/activity?tab=changes");
    expect(activityHref({ tab: "events", level: "error" })).toBe("/activity?level=error");
    expect(activityHref({ tab: "events", level: "warn", core: "tools", from: "2026-11-01", cursor: "c1" })).toBe(
      "/activity?level=warn&core=tools&from=2026-11-01&cursor=c1",
    );
  });

  it("carries only the filters of its own tab, so a link between tabs holds no stale one", () => {
    const mixed = { level: "error" as const, core: "tools", actorType: "user" as const, actor: "u1", subjectType: "bot", client: UUID };
    expect(filterValues({ tab: "events", ...mixed })).toEqual({ client: UUID, level: "error", core: "tools" });
    expect(filterValues({ tab: "changes", ...mixed })).toEqual({ client: UUID, actorType: "user", actor: "u1", subjectType: "bot" });
    expect(activityHref({ tab: "changes", ...mixed, cursor: "c" })).toBe(`/activity?tab=changes&client=${UUID}&actorType=user&actor=u1&subjectType=bot&cursor=c`);
  });

  it("round-trips: a built URL reads back as the same query", () => {
    const query = { tab: "changes" as const, client: UUID, actor: "leads", subjectType: "lead", from: "2026-01-02", to: "2026-03-04" };
    const params = Object.fromEntries(new URL(activityHref(query), "http://x").searchParams);
    expect(readQuery(params)).toEqual(query);
  });
});

describe("rangeOf", () => {
  it("starts at the day's start in UTC and ends at the next day's start, so the last day counts", () => {
    const { from, to } = rangeOf({ from: "2026-11-01", to: "2026-11-30" });
    expect(from?.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    expect(to?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(rangeOf({ to: "2026-12-31" }).to?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(rangeOf({})).toEqual({ from: undefined, to: undefined });
  });
});