import { describe, expect, it } from "vitest";

import { contactsHref, filtersOf, filterValues, readQuery } from "./_query";

const id = "2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11";

describe("readQuery", () => {
  it("keeps a valid filter and drops anything else, never echoing it", () => {
    expect(readQuery({ bot: id, appearance: "ana@example.test", from: "2026-02-30", to: "2026-03-01", delivery: "failed", cursor: " abc " }, "admin")).toStrictEqual({
      bot: id,
      appearance: undefined,
      from: undefined,
      to: "2026-03-01",
      delivery: "failed",
      cursor: "abc",
    });
  });

  it("gives a client user only \"delivered or not\": pending and failed would tell it what the admin alone may know", () => {
    for (const delivery of ["failed", "pending", "none"]) expect(readQuery({ delivery }, "client").delivery).toBeUndefined();
    for (const delivery of ["delivered", "undelivered"]) expect(readQuery({ delivery }, "client").delivery).toBe(delivery);
    expect(readQuery({ delivery: "undelivered" }, "admin").delivery).toBeUndefined();
  });

  it("takes the first of a repeated parameter and cuts a huge cursor", () => {
    expect(readQuery({ bot: [id, "x"], cursor: "c".repeat(5000) }, "admin")).toMatchObject({ bot: id, cursor: "c".repeat(512) });
  });
});

describe("filtersOf", () => {
  it("makes the last day count: the core's end is exclusive, so it is the next day's start in UTC", () => {
    const { from, to } = filtersOf({ from: "2026-02-28", to: "2026-02-28" });
    expect(from).toBe("2026-02-28");
    expect(to).toStrictEqual(new Date("2026-03-01T00:00:00Z"));
    expect(filtersOf({}).to).toBeUndefined();
  });

  it("renames the ids for the core", () => {
    expect(filtersOf({ bot: id, appearance: id, delivery: "none" })).toMatchObject({ botId: id, appearanceId: id, delivery: "none" });
  });
});

describe("URLs", () => {
  it("carry only the filters that are set, and the cursor on the links that page", () => {
    expect(filterValues({ bot: id, delivery: "failed", from: undefined, cursor: "c" })).toStrictEqual({ bot: id, delivery: "failed" });
    expect(contactsHref("/contacts", {})).toBe("/contacts");
    expect(contactsHref("/contacts", { delivery: "delivered", cursor: "c1" })).toBe("/contacts?delivery=delivered&cursor=c1");
  });
});
