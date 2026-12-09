import { describe, expect, it } from "vitest";

import type { FormField, Lead } from "@/cores/leads";

import { clip, deliveryDetails, detailFields, mainColumns } from "./_view";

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
