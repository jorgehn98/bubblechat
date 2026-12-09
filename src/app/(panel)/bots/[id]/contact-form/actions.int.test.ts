import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { getForm, setWebhook } from "@/cores/leads";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { noop } from "@/app/dev/ui/_actions";
import { copy } from "@/app/dev/ui/templates/lead-form/_copy";
import { LeadFormTemplate } from "@/ui/templates/leads/LeadFormTemplate";

import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import { saveLeadFormAction, testWebhookAction } from "./actions";

let current: ScopeResult;

// What the panel's guards read, replaced so a test says who is asking; the guards themselves are the real ones.
vi.mock("@/cores/access", async (importOriginal) => ({ ...(await importOriginal<typeof access>()), getScope: async () => current }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en" }));

// A webhook that answers what the test says and remembers the headers it got.
let reply = 200;
const received: IncomingHttpHeaders[] = [];
const server = createServer((request, response) => {
  received.push(request.headers);
  request.resume();
  request.on("end", () => response.writeHead(reply).end());
});
let local = "";

beforeAll(async () => {
  await runMigrations(inject("testDatabaseUrl"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  local = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  await updateSettings(admin, { internalHosts: ["127.0.0.1"] });
});
afterAll(async () => {
  await updateSettings(admin, { internalHosts: null });
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeDb();
});
beforeEach(() => {
  current = signedIn(admin);
  reply = 200;
  received.length = 0;
});

/** The editor as the page renders it from the state a save sent back. */
const editorHtml = (initial: NonNullable<Awaited<ReturnType<typeof saveLeadFormAction>>["values"]>) =>
  renderToStaticMarkup(
    createElement(LeadFormTemplate, {
      title: "t",
      initial,
      retention: { text: "24 meses", href: "/bots/b?tab=settings" },
      locales: [{ code: "es", label: "ES" }, { code: "en", label: "EN" }],
      maxFields: 12,
      action: noop,
      testAction: noop,
      canTest: true,
      texts: copy.es.texts,
    }),
  );

/** A whole editor post whose third field has the given key: a name, a type and a flag on each row, and a secret and a plain header. */
const typed = (key: string): Array<[string, string]> => [
      ["enabled", "on"],
      ["fields.0.key", "email"],
      ["fields.0.type", "email"],
      ["fields.0.required", "on"],
      ["fields.0.labels.es", "Correo"],
      ["fields.0.labels.en", "Email"],
      ["fields.1.key", "company"],
      ["fields.1.type", "text"],
      ["fields.1.labels.es", "Empresa"],
      ["fields.1.labels.en", "Company"],
      ["fields.2.key", key],
      ["fields.2.type", "phone"],
      ["fields.2.required", "on"],
      ["fields.2.labels.es", "Teléfono"],
      ["fields.2.labels.en", "Phone"],
      ["webhook.url", "https://hooks.example.com/lead"],
      ["webhook.enabled", "on"],
      ["webhook.headers.0.name", "Authorization"],
      ["webhook.headers.0.secret", "on"],
      ["webhook.headers.0.value", "Bearer typed-secret"],
      ["webhook.headers.1.name", "X-Source"],
      ["webhook.headers.1.value", "bubblechat"],
    ];

const form = (entries: Array<[string, string]>): FormData => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};
const fields = (extra: Array<[string, string]> = []): Array<[string, string]> => [
  ["fields.0.key", "email"],
  ["fields.0.type", "email"],
  ["fields.0.required", "on"],
  ["fields.0.labels.es", "Correo"],
  ["fields.0.labels.en", "Email"],
  ["fields.1.key", "company"],
  ["fields.1.type", "text"],
  ["fields.1.labels.es", "Empresa"],
  ["fields.1.labels.en", "Company"],
  ...extra,
];
const secret = (value: Array<[string, string]>): Array<[string, string]> => [["webhook.headers.0.name", "Authorization"], ["webhook.headers.0.secret", "on"], ...value];
const storedHeaders = async (botId: string) =>
  [...(await getDb().execute<{ headers: Array<{ name: string; valueEnc?: string }> }>(sql`select headers from led_forms where bot_id = ${botId}`))][0]!.headers;

describe("saveLeadFormAction", () => {
  it("saves the form and the webhook, and a secret header is stored encrypted and never read back", async () => {
    const { botId } = await seedBot();
    const state = await saveLeadFormAction(
      botId,
      {},
      form([
        ["enabled", "on"],
        ...fields(),
        ["webhook.url", "https://hooks.example.com/lead"],
        ["webhook.enabled", "on"],
        ["webhook.headers.0.name", "Authorization"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.value", "Bearer s3cr3t-value"],
        ["webhook.headers.1.name", "X-Source"],
        ["webhook.headers.1.value", "bubblechat"],
      ]),
    );

    expect(state.notice).toStrictEqual({ tone: "success", text: "Contact form saved." });
    expect(state.errors).toBeUndefined();
    const saved = await getForm(admin, botId);
    expect(saved.enabled).toBe(true);
    expect(saved.fields.map((f) => f.key)).toStrictEqual(["email", "company"]);
    expect(saved.webhook).toStrictEqual({
      url: "https://hooks.example.com/lead",
      enabled: true,
      format: "envelope",
      headers: [
        { name: "Authorization", secret: true, configured: true },
        { name: "X-Source", secret: false, value: "bubblechat" },
      ],
    });
    expect(JSON.stringify(saved)).not.toContain("s3cr3t");
    expect(JSON.stringify(await storedHeaders(botId))).not.toContain("s3cr3t");
  });

  it("keeps a saved secret when the editor posts keep and no value, and replaces it when it posts one", async () => {
    const { botId } = await seedBot();
    const save = (header: Array<[string, string]>) =>
      saveLeadFormAction(botId, {}, form([...fields(), ["webhook.url", "https://hooks.example.com/lead"], ...header]));

    await save(secret([["webhook.headers.0.value", "Bearer one"]]));
    const [first] = await storedHeaders(botId);
    expect(first?.valueEnc).toBeTruthy();

    expect((await save(secret([["webhook.headers.0.keep", "1"]]))).notice?.tone).toBe("success");
    expect((await storedHeaders(botId))[0]?.valueEnc).toBe(first?.valueEnc);

    await save(secret([["webhook.headers.0.value", "Bearer two"]]));
    const [replaced] = await storedHeaders(botId);
    expect(replaced?.valueEnc).toBeTruthy();
    expect(replaced?.valueEnc).not.toBe(first?.valueEnc);
  });

  it("refuses with the editor's own names, saves nothing and hands no header back", async () => {
    const { botId } = await seedBot();
    const state = await saveLeadFormAction(
      botId,
      {},
      form([
        ["enabled", "on"],
        ...fields([
          ["fields.2.key", "Empresa "],
          ["fields.2.type", "text"],
          ["fields.2.labels.es", "Otra"],
        ]),
        ["webhook.url", "http://insecure.example.com/lead"],
        ["webhook.enabled", "on"],
        ["webhook.headers.0.name", "Host"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.value", "Bearer typed-secret"],
      ]),
    );

    expect(Object.keys(state.errors ?? {}).toSorted()).toStrictEqual([
      "fields.2.key",
      "fields.2.labels.en",
      "webhook.headers.0.name",
    ]);
    expect(state.errors?.["fields.2.labels.en"]).toBe("The label is missing: the bot uses it with visitors who write in this language.");
    expect(state.errors?.["webhook.headers.0.name"]).toBe("The delivery sets this header itself or it is not allowed: use another name.");
    expect(state.notice).toStrictEqual({ tone: "danger", text: "Not saved: fix the fields marked in red." });
    // What goes back: the whole form as typed, with a secret header still a secret and its value not among it.
    expect(state.values).toStrictEqual({
      enabled: true,
      fields: expect.arrayContaining([expect.objectContaining({ key: "Empresa ", type: "text" })]),
      webhook: { url: "http://insecure.example.com/lead", enabled: true, format: "envelope", headers: [{ name: "Host", secret: true, pending: true }] },
    });
    expect(JSON.stringify(state)).not.toContain("typed-secret");
    const unchanged = await getForm(admin, botId);
    expect(unchanged).toMatchObject({ enabled: false, webhook: { url: "", enabled: false, headers: [] } });
    expect(unchanged.fields.map((f) => f.key)).toStrictEqual(["email"]);
  });

  it("keeps the types, flags and secret marks of a partly refused save, and never turns a secret into a plain header", async () => {
    const { botId } = await seedBot();

    // The webhook part is saved and the form part refused (a key with a capital): what comes back is the form as typed
    // (types and required flags included) and the webhook as saved, where the secret is stored and no longer pending.
    const first = await saveLeadFormAction(botId, {}, form(typed("Telefono")));
    expect(first.errors).toStrictEqual({ "fields.2.key": expect.any(String) });
    expect(first.values?.fields.map((f) => [f.key, f.type, f.required])).toStrictEqual([
      ["email", "email", true],
      ["company", "text", false],
      ["Telefono", "phone", true],
    ]);
    expect(first.values?.webhook).toStrictEqual({
      url: "https://hooks.example.com/lead",
      enabled: true,
      format: "envelope",
      headers: [
        { name: "Authorization", secret: true },
        { name: "X-Source", secret: false, value: "bubblechat" },
      ],
    });
    expect(JSON.stringify(first)).not.toContain("typed-secret");

    // The editor rebuilt from that state renders the secret as saved and posts keep, never a value or a plain header.
    const html = editorHtml(first.values!);
    expect(html).toContain('name="webhook.headers.0.keep"');
    expect(html).toContain('name="webhook.headers.0.secret" value="on"');
    expect(html).not.toContain("typed-secret");
    expect(html).toMatch(/<option value="phone" selected/);
    expect(html).toMatch(/name="fields\.2\.required"[^>]*checked/);

    // Fixing the key and saving again, as the editor would post it (the saved secret kept), leaves it a secret.
    const second = await saveLeadFormAction(
      botId,
      first,
      form([...typed("telefono").filter(([name]) => !name.startsWith("webhook.headers.0.")), ["webhook.headers.0.name", "Authorization"], ["webhook.headers.0.secret", "on"], ["webhook.headers.0.keep", "1"]]),
    );
    expect(second.notice?.tone).toBe("success");
    expect((await getForm(admin, botId)).webhook.headers).toStrictEqual([
      { name: "Authorization", secret: true, configured: true },
      { name: "X-Source", secret: false, value: "bubblechat" },
    ]);
    expect(JSON.stringify(await storedHeaders(botId))).not.toContain("typed-secret");
  });

  it("saves the body format and rebuilds the editor from it, keeps the stored one when none is posted, and takes a tampered one as none", async () => {
    const { botId } = await seedBot();
    const save = (format?: string) =>
      saveLeadFormAction(botId, {}, form([...fields(), ["webhook.url", "https://hooks.example.com/lead"], ...(format === undefined ? [] : [["webhook.format", format] as [string, string]])]));

    expect((await getForm(admin, botId)).webhook.format).toBe("envelope");
    const flat = await save("flat");
    expect(flat.notice?.tone).toBe("success");
    expect(flat.values?.webhook.format).toBe("flat");
    expect((await getForm(admin, botId)).webhook.format).toBe("flat");
    expect(editorHtml(flat.values!)).toMatch(/<option value="flat" selected/);

    // A post with no format, or one the editor does not offer, is not a change.
    expect((await save()).values?.webhook.format).toBe("flat");
    expect((await save("xml")).notice?.tone).toBe("success");
    expect((await getForm(admin, botId)).webhook.format).toBe("flat");

    const back = await save("envelope");
    expect(back.values?.webhook.format).toBe("envelope");
    expect((await getForm(admin, botId)).webhook.format).toBe("envelope");
    expect(editorHtml(back.values!)).toMatch(/<option value="envelope" selected/);
  });

  it("brings back the format as saved when only the form part is refused, and as typed when the webhook is", async () => {
    const { botId } = await seedBot();

    // The webhook part is saved, flat, and the form part refused (a key with a capital).
    const formRefused = await saveLeadFormAction(botId, {}, form([...typed("Telefono"), ["webhook.format", "flat"]]));
    expect(formRefused.errors).toStrictEqual({ "fields.2.key": expect.any(String) });
    expect(formRefused.values?.webhook.format).toBe("flat");
    expect((await getForm(admin, botId)).webhook.format).toBe("flat");

    // Now the webhook part is refused (an http URL) with the other format typed: nothing is saved, and the editor shows what was typed.
    const webhookRefused = await saveLeadFormAction(botId, formRefused, form([...fields(), ["webhook.url", "http://insecure.example.com/lead"], ["webhook.format", "envelope"]]));
    expect(webhookRefused.errors).toStrictEqual({ "webhook.url": expect.any(String) });
    expect(webhookRefused.values?.webhook).toMatchObject({ url: "http://insecure.example.com/lead", format: "envelope" });
    expect((await getForm(admin, botId)).webhook).toMatchObject({ url: "https://hooks.example.com/lead", format: "flat" });
    expect(editorHtml(webhookRefused.values!)).toMatch(/<option value="envelope" selected/);
  });

  it("brings back a secret that was typed in a refused webhook as pending, still a secret, to be typed again", async () => {
    const { botId } = await seedBot();
    const state = await saveLeadFormAction(
      botId,
      {},
      form([
        ...fields(),
        ["webhook.url", "http://insecure.example.com/lead"],
        ["webhook.headers.0.name", "Authorization"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.value", "Bearer typed-secret"],
      ]),
    );
    expect(state.values?.webhook.headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);
    const html = editorHtml(state.values!);
    // A password input to type it again, with the secret box on: posted as it is, it is a secret again, never a plain header.
    expect(html).toMatch(/type="password"[^>]*name="webhook\.headers\.0\.value"|name="webhook\.headers\.0\.value"[^>]*type="password"/);
    expect(html).toMatch(/name="webhook\.headers\.0\.secret"[^>]*checked/);
    expect(html).not.toContain("typed-secret");
    expect(html).not.toContain('name="webhook.headers.0.keep"');
  });

  it("says that only part was saved even when the refusal has no field to mark", async () => {
    const { botId } = await seedBot();
    // The form part is refused as a whole (too many fields: a count, not a row), the webhook is saved.
    const many = Array.from({ length: 13 }, (_, i): Array<[string, string]> => [
      [`fields.${i}.key`, i === 0 ? "email" : `k${i}`],
      [`fields.${i}.type`, i === 0 ? "email" : "text"],
      ...(i === 0 ? ([[`fields.0.required`, "on"]] as Array<[string, string]>) : []),
      [`fields.${i}.labels.es`, "x"],
      [`fields.${i}.labels.en`, "x"],
    ]).flat();
    const state = await saveLeadFormAction(botId, {}, form([...many, ["webhook.url", "https://hooks.example.com/lead"]]));
    expect(state.errors).toStrictEqual({});
    expect(state.notice?.tone).toBe("danger");
    expect(state.notice?.text.startsWith("Only part was saved. ")).toBe(true);
    expect((await getForm(admin, botId)).webhook.url).toBe("https://hooks.example.com/lead");
  });

  it("answers an unknown bot with a 404, like the test action does, and saves nothing", async () => {
    await expect(saveLeadFormAction("2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11", {}, form(fields()))).rejects.toThrow("not-found");
    await expect(saveLeadFormAction("not-a-uuid", {}, form(fields()))).rejects.toThrow("not-found");
  });

  it("puts a refused URL under the URL's own field", async () => {
    const { botId } = await seedBot();
    const state = await saveLeadFormAction(botId, {}, form([...fields(), ["webhook.url", "http://insecure.example.com/lead"], ["webhook.enabled", "on"]]));
    expect(state.errors).toStrictEqual({ "webhook.url": "The URL must start with https://. Only the internal hosts the instance allows accept http." });
  });

  it("says that only part was saved when one of the two commands is refused", async () => {
    const { botId } = await seedBot();
    const state = await saveLeadFormAction(
      botId,
      {},
      form([...fields([["fields.2.key", "Bad key"], ["fields.2.type", "text"], ["fields.2.labels.es", "x"], ["fields.2.labels.en", "x"]]), ["webhook.url", "https://hooks.example.com/lead"]]),
    );
    expect(state.errors).toStrictEqual({ "fields.2.key": expect.stringContaining("lowercase") });
    expect(state.notice).toStrictEqual({ tone: "danger", text: "Only part was saved: fix the fields marked in red to save the rest." });
    expect((await getForm(admin, botId)).webhook.url).toBe("https://hooks.example.com/lead");
  });

  it("asks for a stored secret again when the webhook moves to another host, in words and with an empty field", async () => {
    const { botId } = await seedBot();
    await setWebhook(admin, botId, { url: local, enabled: false, headers: [{ name: "Authorization", secret: true, value: "Bearer for-the-receiver" }] });

    const state = await saveLeadFormAction(
      botId,
      {},
      form([
        ...fields(),
        ["webhook.url", "https://elsewhere.example.com/lead"],
        ["webhook.headers.0.name", "Authorization"],
        ["webhook.headers.0.secret", "on"],
        ["webhook.headers.0.keep", "1"],
      ]),
    );

    expect(state.errors).toStrictEqual({ "webhook.headers.0.value": "The URL is no longer the one this secret was saved for (its scheme, host or port changed, or it had been cleared): type the value again." });
    expect(state.values?.webhook.headers).toStrictEqual([{ name: "Authorization", secret: true, pending: true }]);
    expect((await getForm(admin, botId)).webhook.url).toBe(local);
  });

  it("is the admin's alone: a client user gets a 404 and changes nothing, and so does an anonymous one a redirect", async () => {
    const seeded = await seedBot();
    const posted = form([["enabled", "on"], ...fields(), ["webhook.url", "https://hooks.example.com/lead"]]);

    current = signedIn(seeded.client);
    await expect(saveLeadFormAction(seeded.botId, {}, posted)).rejects.toThrow("not-found");
    await expect(testWebhookAction(seeded.botId, {}, new FormData())).rejects.toThrow("not-found");
    current = { status: "anonymous" };
    await expect(saveLeadFormAction(seeded.botId, {}, posted)).rejects.toThrow("redirect:/login");

    expect(await getForm(admin, seeded.botId)).toMatchObject({ enabled: false, webhook: { url: "" } });
  });
});

describe("testWebhookAction", () => {
  it("says there is no webhook to test before one is saved", async () => {
    const { botId } = await seedBot();
    expect(await testWebhookAction(botId, {}, new FormData())).toStrictEqual({ test: { ok: false, code: "no_webhook", duration: undefined } });
  });

  it("sends the example in the flat shape when the saved webhook is flat", async () => {
    const { botId } = await seedBot();
    await setWebhook(admin, botId, { url: local, enabled: false, headers: [], format: "flat" });
    expect((await testWebhookAction(botId, {}, new FormData())).test).toMatchObject({ ok: true, status: "200" });
    expect(received).toHaveLength(1);
  });

  it("sends the example to the saved URL with its secret header, and tells the status and the duration, never the body", async () => {
    const { botId } = await seedBot();
    await setWebhook(admin, botId, { url: local, enabled: false, headers: [{ name: "Authorization", secret: true, value: "Bearer for-the-receiver" }] });

    const state = await testWebhookAction(botId, {}, new FormData());

    expect(state.test).toMatchObject({ ok: true, status: "200" });
    expect(state.test && "duration" in state.test ? state.test.duration : "").toMatch(/^\d+ ms$|^[\d.]+ s$/);
    expect(received).toHaveLength(1);
    expect(received[0]?.authorization).toBe("Bearer for-the-receiver");
  });

  it("tells the code of a failing webhook", async () => {
    const { botId } = await seedBot();
    await setWebhook(admin, botId, { url: local, enabled: false, headers: [] });
    reply = 500;
    expect((await testWebhookAction(botId, {}, new FormData())).test).toMatchObject({ ok: false, code: "http_500" });
  });

  it("answers an unknown bot with a 404", async () => {
    await expect(testWebhookAction("2f1c0a52-0b0e-4c53-9a2e-6a1d6b0b1c11", {}, new FormData())).rejects.toThrow("not-found");
  });
});
