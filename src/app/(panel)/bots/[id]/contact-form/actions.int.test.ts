import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { updateSettings } from "@/cores/instance";
import { getForm, setWebhook } from "@/cores/leads";
import { closeDb, getDb, runMigrations } from "@/platform/db";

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

    expect(state).toStrictEqual({ notice: { tone: "success", text: "Contact form saved." } });
    const saved = await getForm(admin, botId);
    expect(saved.enabled).toBe(true);
    expect(saved.fields.map((f) => f.key)).toStrictEqual(["email", "company"]);
    expect(saved.webhook).toStrictEqual({
      url: "https://hooks.example.com/lead",
      enabled: true,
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
    // What goes back: the plain inputs only.
    expect(state.values).toStrictEqual({ enabled: true, webhook: { url: "http://insecure.example.com/lead", enabled: true } });
    expect(JSON.stringify(state)).not.toContain("typed-secret");
    const unchanged = await getForm(admin, botId);
    expect(unchanged).toMatchObject({ enabled: false, webhook: { url: "", enabled: false, headers: [] } });
    expect(unchanged.fields.map((f) => f.key)).toStrictEqual(["email"]);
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
