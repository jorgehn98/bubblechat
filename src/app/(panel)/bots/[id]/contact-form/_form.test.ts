import { describe, expect, it } from "vitest";

import { LEAD_FORM_LIMITS, type FormConfig } from "@/cores/leads";

import { durationText, editorStateOf, leadFormTarget, readLeadForm, testResultOf } from "./_form";

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

const email: Array<[string, string]> = [
  ["fields.0.key", "email"],
  ["fields.0.type", "email"],
  ["fields.0.required", "on"],
  ["fields.0.labels.es", "Correo"],
  ["fields.0.labels.en", "Email"],
];
const company: Array<[string, string]> = [
  ["fields.1.key", "company"],
  ["fields.1.type", "textarea"],
  ["fields.1.labels.es", "Empresa"],
  ["fields.1.labels.en", "Company"],
];

const formatPosted = (value?: string) =>
  readLeadForm(form([...email, ...(value === undefined ? [] : [["webhook.format", value] as [string, string]])])).webhook.format;

describe("readLeadForm", () => {
  it("reads the switches, the fields in the editor's order and the webhook, and nothing else", () => {
    const posted = form([
      ["enabled", "on"],
      ...email,
      ...company,
      ["webhook.url", "https://hooks.example.com/lead"],
    ]);
    expect(readLeadForm(posted)).toStrictEqual({
      form: {
        enabled: true,
        fields: [
          { key: "email", type: "email", required: true, labels: { es: "Correo", en: "Email" } },
          // An unchecked box posts nothing: not required.
          { key: "company", type: "textarea", required: false, labels: { es: "Empresa", en: "Company" } },
        ],
      },
      webhook: { url: "https://hooks.example.com/lead", headers: [], enabled: false, format: undefined },
    });
  });

  it("reads the label of each other visitor language the editor posted, and none it did not post or outside the catalogue", () => {
    const { form: read } = readLeadForm(
      form([...email, ["fields.0.labels.fr", "Adresse e-mail"], ["fields.0.labels.de", ""], ["fields.0.labels.ja", "メール"], ["fields.0.labels.constructor", "x"]]),
    );
    expect(read.fields[0]?.labels).toStrictEqual({ es: "Correo", en: "Email", fr: "Adresse e-mail", de: "" });
  });

  it("reads the body format the editor offers, and takes anything else as not sent so the stored one stays", () => {
    expect(formatPosted("flat")).toBe("flat");
    expect(formatPosted("envelope")).toBe("envelope");
    expect(formatPosted("xml")).toBeUndefined();
    expect(formatPosted()).toBeUndefined();
  });

  it("takes a type the editor does not offer as the plainest one, and a missing label as empty so the core refuses it", () => {
    const { form: read } = readLeadForm(form([...email, ["fields.1.key", "x"], ["fields.1.type", "javascript"], ["fields.1.labels.es", "X"]]));
    expect(read.fields[1]).toStrictEqual({ key: "x", type: "text", required: false, labels: { es: "X", en: "" } });
  });

  it("sends a saved secret that was left as it is without a value, so the core keeps the stored one", () => {
    const { webhook } = readLeadForm(
      form([
        ["webhook.headers.0.name", "Authorization"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.keep", "1"],
        // Not posted by the editor in this state; ignored if it comes anyway.
        ["webhook.headers.0.value", "ignored"],
      ]),
    );
    expect(webhook.headers).toStrictEqual([{ name: "Authorization", secret: true }]);
  });

  it("sends a replaced or new secret with its value, and a plain header with its own", () => {
    const { webhook } = readLeadForm(
      form([
        ["webhook.headers.0.name", "Authorization"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.value", "Bearer new"],
        ["webhook.headers.1.name", "X-Source"],
        ["webhook.headers.1.value", "bubblechat"],
        ["webhook.headers.2.name", "X-Empty"],
        ["webhook.headers.2.secret", "on"],
        ["webhook.headers.2.value", ""],
      ]),
    );
    expect(webhook.headers).toStrictEqual([
      { name: "Authorization", secret: true, value: "Bearer new" },
      { name: "X-Source", secret: false, value: "bubblechat" },
      // A secret with no value and not kept: the core keeps a stored one of that name or says it is required.
      { name: "X-Empty", secret: true, value: "" },
    ]);
  });

  it("reads one row more than the limits, for the core to refuse, and no more", () => {
    const fields = Array.from({ length: 40 }, (_, i): Array<[string, string]> => [[`fields.${i}.key`, `k${i}`]]).flat();
    const headers = Array.from({ length: 40 }, (_, i): Array<[string, string]> => [[`webhook.headers.${i}.name`, `H${i}`]]).flat();
    const { form: read, webhook } = readLeadForm(form([...fields, ...headers]));
    expect(read.fields).toHaveLength(LEAD_FORM_LIMITS.maxFields + 1);
    expect(webhook.headers).toHaveLength(LEAD_FORM_LIMITS.maxHeaders + 1);
  });
});

describe("editorStateOf", () => {
  const saved: FormConfig = {
    botId: "b",
    enabled: false,
    fields: [{ key: "email", labels: { es: "Correo", en: "Email" }, type: "email", required: true }],
    retentionMonths: 24,
    webhook: { url: "https://saved.example.com/x", enabled: false, format: "envelope", headers: [{ name: "Authorization", secret: true, configured: true }, { name: "X-Env", secret: false, value: "prod" }] },
  };
  const posted = readLeadForm(
    form([
      ["enabled", "on"],
      ["fields.0.key", "email"],
      ["fields.0.type", "email"],
      ["fields.0.required", "on"],
      ["fields.0.labels.es", "Correo"],
      ["fields.0.labels.en", "Email"],
      ["fields.1.key", "Empresa"],
      ["fields.1.type", "phone"],
      ["fields.1.required", "on"],
      ["fields.1.labels.es", "Empresa"],
      ["fields.1.labels.en", "Company"],
      ["webhook.url", "https://typed.example.com/x"],
      ["webhook.enabled", "on"],
      ["webhook.format", "flat"],
      ["webhook.headers.0.name", "Authorization"],
      ["webhook.headers.0.secret", "on"],
      ["webhook.headers.0.keep", "1"],
      ["webhook.headers.1.name", "X-Token"],
      ["webhook.headers.1.secret", "on"],
      ["webhook.headers.1.value", "typed-secret"],
      ["webhook.headers.2.name", "X-Env"],
      ["webhook.headers.2.value", "staging"],
    ]),
  );

  it("keeps what was posted for a refused part: types, flags and header names and secret flags, but no secret's value", () => {
    const state = editorStateOf(posted, saved, { form: false, webhook: false });
    expect(state.enabled).toBe(true);
    expect(state.fields[1]).toStrictEqual({ key: "Empresa", type: "phone", required: true, labels: { es: "Empresa", en: "Company" } });
    expect(state.webhook).toStrictEqual({
      url: "https://typed.example.com/x",
      enabled: true,
      // What was typed, like the rest of a refused part.
      format: "flat",
      headers: [
        // A stored secret left as it is stays stored.
        { name: "Authorization", secret: true },
        // A typed one was not stored: it is asked for again, and stays a secret.
        { name: "X-Token", secret: true, pending: true },
        { name: "X-Env", secret: false, value: "staging" },
      ],
    });
    expect(JSON.stringify(state)).not.toContain("typed-secret");
  });

  it("keeps the stored format for a refused webhook posted without one", () => {
    const withoutFormat = readLeadForm(form([["webhook.url", "https://typed.example.com/x"]]));
    expect(editorStateOf(withoutFormat, { ...saved, webhook: { ...saved.webhook, format: "flat" } }, { form: false, webhook: false }).webhook.format).toBe("flat");
  });

  it("takes an accepted part from what the core holds, so a secret that was just stored comes back as saved", () => {
    const state = editorStateOf(posted, saved, { form: false, webhook: true });
    expect(state.fields[1]?.key).toBe("Empresa");
    expect(state.webhook).toStrictEqual({
      url: "https://saved.example.com/x",
      enabled: false,
      // What the core holds, not what was typed.
      format: "envelope",
      headers: [{ name: "Authorization", secret: true }, { name: "X-Env", secret: false, value: "prod" }],
    });
    expect(editorStateOf(posted, saved, { form: true, webhook: false })).toMatchObject({ enabled: false, fields: saved.fields, webhook: { url: "https://typed.example.com/x" } });
  });
});

describe("leadFormTarget", () => {
  it.each([
    ["url", { key: "webhook.url", wording: "webhookUrl" }],
    ["fields.2.key", { key: "fields.2.key", wording: "leadKey" }],
    ["fields.1.labels.en", { key: "fields.1.labels.en", wording: "leadLabel" }],
    ["headers.0.name", { key: "webhook.headers.0.name", wording: "headerName" }],
    ["headers.3.value", { key: "webhook.headers.3.value", wording: "headerValue" }],
    // The editor has no place for these: the form-level text says it.
    ["fields", undefined],
    ["fields.0.type", undefined],
    ["fields.1.required", undefined],
    ["headers", undefined],
    ["input", undefined],
  ])("%s", (path, expected) => {
    expect(leadFormTarget(path)).toStrictEqual(expected);
  });
});

describe("the test's answer", () => {
  it("writes a duration in milliseconds, then in seconds of the locale", () => {
    expect(durationText("es", 312)).toBe("312 ms");
    expect(durationText("es", 1800)).toBe("1,8 s");
    expect(durationText("en", 1800)).toBe("1.8 s");
  });

  it("gives the status and the duration of a success, and the code of a failure", () => {
    expect(testResultOf("en", { ok: true, status: 204, durationMs: 40, timeSaved: 5 })).toStrictEqual({ ok: true, status: "204", duration: "40 ms", timeSaved: "Time saved: 5 minutes." });
    expect(testResultOf("en", { ok: false, code: "http_502", durationMs: 2500 })).toStrictEqual({ ok: false, code: "http_502", duration: "2.5 s" });
    expect(testResultOf("en", { ok: false, code: "no_webhook" })).toStrictEqual({ ok: false, code: "no_webhook", duration: undefined });
  });
});
