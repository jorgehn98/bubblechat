import { describe, expect, it } from "vitest";

import type { FormField, Lead } from "@/cores/leads";

import { dictionary } from "@/platform/i18n";
import { errorCodeText } from "@/ui/templates/leads/delivery";

import { clip, deleteOn, deliveryDetails, detailFields, mainColumns } from "./_view";

const field = (key: string, type: FormField["type"], es: string, en = es): FormField => ({ key, type, required: false, labels: { es, en } });
const email = field("email", "email", "Correo", "Email");
const name = field("name", "text", "Nombre", "Name");
const phone = field("phone", "phone", "Teléfono", "Phone");
const note = field("note", "textarea", "Nota", "Note");

describe("mainColumns", () => {
  it("takes the first two fields after the email that fit a cell, with their labels in the panel's language", () => {
    expect(mainColumns([[email, note, name, phone, field("city", "text", "Ciudad")]], "en")).toStrictEqual([
      { key: "name", label: "Name" },
      { key: "phone", label: "Phone" },
    ]);
  });

  it("joins the forms of several bots without repeating a field", () => {
    expect(mainColumns([[email, name], [email, name, phone]], "es").map((c) => c.key)).toStrictEqual(["name", "phone"]);
    expect(mainColumns([], "es")).toStrictEqual([]);
  });
});

describe("detailFields", () => {
  it("lists the form's fields in order without the email, then the stored values of a field the form no longer has, under their key", () => {
    expect(detailFields([email, name, phone], { email: "a@x.test", name: "Ana", old_field: "kept", phone: "" }, "es")).toStrictEqual([
      { label: "Nombre", value: "Ana" },
      // Blank is no data (the template draws the dash).
      { label: "Teléfono", value: undefined },
      { label: "old_field", value: "kept" },
    ]);
  });

  it("shows no value for a field named like a property every object has", () => {
    expect(detailFields([email, field("constructor", "text", "Constructora")], { email: "a@x.test" }, "es")).toStrictEqual([{ label: "Constructora", value: undefined }]);
  });
});

describe("deliveryDetails", () => {
  const failed = {
    delivery: "failed",
    attempts: 7,
    lastErrorCode: "http_502",
    revision: 2,
    deliveredAt: null,
    lastAttemptAt: new Date("2026-12-09T10:30:00Z"),
  } as Lead;
  const delivered = { delivery: "delivered", revision: 1, deliveredAt: new Date("2026-12-09T10:30:00Z") } as Lead;

  it("gives the admin the attempts, the error code, the time of the last attempt and the revision", () => {
    expect(deliveryDetails("admin", failed, "en")).toStrictEqual({
      status: "failed",
      deliveredAt: undefined,
      attempts: "7",
      lastError: "http_502",
      lastAttempt: expect.stringMatching(/2026/),
      revision: "2",
    });
  });

  it("gives a client user the state and the delivery time only, even from a lead that carries the rest", () => {
    expect(deliveryDetails("client", failed, "en")).toStrictEqual({ status: "failed", deliveredAt: undefined });
    expect(deliveryDetails("client", delivered, "es")).toStrictEqual({ status: "delivered", deliveredAt: expect.stringMatching(/2026/) });
  });
});

describe("clip", () => {
  it("leaves no data as no data and cuts a long value by characters, not by code units", () => {
    expect(clip(undefined)).toBeUndefined();
    expect(clip("")).toBeUndefined();
    expect(clip("short")).toBe("short");
    const cut = clip("😀".repeat(100));
    expect(cut).toBe(`${"😀".repeat(59)}…`);
  });
});

const on = (created: string, months: number) => deleteOn(new Date(created), months).toISOString();

describe("deleteOn", () => {
  it("adds the months to the creation, keeping the time of day", () => {
    expect(on("2026-03-15T10:30:00Z", 24)).toBe("2028-03-15T10:30:00.000Z");
    expect(on("2026-11-20T23:59:59Z", 3)).toBe("2027-02-20T23:59:59.000Z");
    expect(on("2026-12-09T08:00:00Z", 120)).toBe("2036-12-09T08:00:00.000Z");
  });

  it("goes to the last day of a month that is shorter than the creation day, as the database does", () => {
    expect(on("2026-01-31T12:00:00Z", 1)).toBe("2026-02-28T12:00:00.000Z");
    expect(on("2027-11-30T12:00:00Z", 3)).toBe("2028-02-29T12:00:00.000Z");
    expect(on("2024-02-29T12:00:00Z", 12)).toBe("2025-02-28T12:00:00.000Z");
  });
});

describe("the words of a delivery's error code", () => {
  // Every code a delivery or a webhook test can store or answer (LED-D7), `http_<n>` apart. The two
  // other outbound codes cannot happen: a delivery reads no response and passes no signal.
  const codes = ["blocked_address", "dns_failed", "timeout", "redirect_refused", "network", "invalid_url", "invalid_request", "secret_unreadable", "webhook_disabled", "enqueue_failed", "internal_error", "stuck", "no_webhook"];

  it.each(["es", "en"] as const)("words every one in %s, and not with the fallback", (locale) => {
    const { errors } = dictionary(locale).leads;
    expect(codes.filter((code) => errorCodeText(code, errors) === errors.other.replace("{code}", code))).toStrictEqual([]);
  });
});
