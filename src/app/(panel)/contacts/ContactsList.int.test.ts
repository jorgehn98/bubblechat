import { sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";

import { getBot } from "@/cores/bots";
import { defineForm } from "@/cores/leads";
import { closeDb, getDb, runMigrations } from "@/platform/db";

import { admin, seedClient } from "./_test-kit";
import { readQuery } from "./_query";
import { ContactsList } from "./ContactsList";

vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "es" }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

describe("ContactsList", () => {
  it("shows the admin one bot's contacts with the form's labels, the delivery state and the error code", async () => {
    const seeded = await seedClient("ana@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${seeded.leadId}`);
    const bot = (await getBot(admin, seeded.botId))!;

    const html = renderToStaticMarkup(await ContactsList({ scope: admin, bot, query: readQuery({}, "admin") }));

    expect(html).toContain("ana@example.test");
    expect(html).toContain(`href="/contacts/${seeded.leadId}"`);
    // The form's first fields after the email, in the panel's language.
    expect(html).toContain(">Nombre<");
    expect(html).toContain(">Teléfono<");
    expect(html).toContain("Ana");
    expect(html).toContain(">Fallido<");
    expect(html).toContain("http_502");
    expect(html).toContain('value="failed"');
    // The export form carries the bot, and goes to the GET route.
    expect(html).toContain('action="/contacts/export"');
    expect(html).toContain(`name="bot" value="${seeded.botId}"`);
  });

  it("shows a client user only delivered or not: no failed state, no error code, no pending", async () => {
    const seeded = await seedClient("ana@example.test");
    await getDb().execute(sql`update led_leads set delivery = 'failed', last_error_code = 'http_502' where id = ${seeded.leadId}`);

    const html = renderToStaticMarkup(await ContactsList({ scope: seeded.client, query: readQuery({}, "client") }));

    expect(html).toContain("ana@example.test");
    expect(html).toContain(">Sin entregar<");
    expect(html).not.toContain("http_502");
    expect(html).not.toContain("Fallido");
    expect(html).not.toContain("Pendiente");
    expect(html).not.toContain('value="failed"');
    // One bot: no bot select.
    expect(html).not.toContain('name="bot"');
  });

  it("names the columns of a client user's list with the form's labels even when the form is off", async () => {
    const seeded = await seedClient("ana@example.test");
    await getDb().execute(sql`update led_forms set enabled = false where bot_id = ${seeded.botId}`);

    const html = renderToStaticMarkup(await ContactsList({ scope: seeded.client, query: readQuery({}, "client") }));

    expect(html).toContain(">Nombre<");
    expect(html).toContain(">Teléfono<");
    expect(html).not.toContain(">name<");
    expect(html).not.toContain(">phone<");
  });

  it("gives both roles the same columns: a long text never takes the place of a short field", async () => {
    const seeded = await seedClient("ana@example.test");
    await defineForm(admin, seeded.botId, {
      enabled: true,
      fields: [
        { key: "email", labels: { es: "Correo electrónico", en: "Email" }, type: "email", required: true },
        { key: "message", labels: { es: "Mensaje", en: "Message" }, type: "textarea", required: false },
        { key: "name", labels: { es: "Nombre", en: "Name" }, type: "text", required: false },
        { key: "phone", labels: { es: "Teléfono", en: "Phone" }, type: "phone", required: false },
      ],
    });
    const bot = (await getBot(admin, seeded.botId))!;
    for (const list of [
      { scope: admin, bot, query: readQuery({}, "admin") },
      { scope: seeded.client, query: readQuery({}, "client") },
    ]) {
      const html = renderToStaticMarkup(await ContactsList(list));
      expect(html).toContain(">Nombre<");
      expect(html).toContain(">Teléfono<");
      expect(html).not.toContain(">Mensaje<");
    }
  });

  it("gives a client user with several bots a bot select, and never lists another client's contacts", async () => {
    const mine = await seedClient("ana@example.test");
    const theirs = await seedClient("luis@example.test");

    const html = renderToStaticMarkup(await ContactsList({ scope: mine.client, query: readQuery({ bot: theirs.botId }, "client") }));
    // A bot that is not its own is dropped from the filter, and the core would show nothing of it anyway.
    expect(html).not.toContain("luis@example.test");
    expect(html).toContain("ana@example.test");
    // Only the client's own bot is a choice.
    expect(html).not.toContain(theirs.botId);
  });
});
