import { describe, expect, it } from "vitest";

import type { AuditEntry } from "@/platform/audit";
import type { EventEntry } from "@/platform/events";
import { dictionary } from "@/platform/i18n";

import { actorFilterHref, changeRows, dataPairs, eventRows, type RowContext } from "./_rows";

const CLIENT = "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c";
const BOT = "9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
const USER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const at = new Date("2026-11-05T23:30:15.000Z");

const ctx = (locale: "es" | "en"): RowContext => ({ locale, texts: dictionary(locale).activity, clients: { [CLIENT]: "Lumbre Norte" } });

const event = (over: Partial<EventEntry>): EventEntry => ({
  id: 1,
  at,
  level: "warn",
  code: "tools.call_failed",
  clientId: null,
  subjectType: null,
  subjectId: null,
  data: {},
  ...over,
});

const change = (over: Partial<AuditEntry> & { actor?: AuditEntry["actor"] }): AuditEntry => ({
  id: 1,
  at,
  actor: { type: "admin", id: USER },
  subject: { type: "bot", id: BOT, clientId: CLIENT },
  change: { action: "bot.pause", fields: ["status"] },
  ...over,
});

describe("eventRows", () => {
  it("shows the time in UTC, the label with its code, the client by name and the subject as a link", () => {
    const [row] = eventRows(
      [event({ clientId: CLIENT, subjectType: "tool", subjectId: BOT, data: { botId: CLIENT, code: "http_502", durationMs: 31, retry: false, last: null } })],
      ctx("en"),
    );
    expect(row).toMatchObject({
      at: "Nov 5, 2026, 11:30:15 PM",
      level: "warn",
      levelLabel: "Warning",
      label: "Tool call failed",
      code: "tools.call_failed",
      client: { text: "Lumbre Norte", isId: false, href: `/clients/${CLIENT}` },
      subject: { typeLabel: "Tool", id: BOT, href: `/bots/${CLIENT}/tools/${BOT}` },
      data: ["botId=" + CLIENT, "code=http_502", "durationMs=31", "retry=false", "last=null"],
    });
  });

  it("does not link a client that did not resolve to a name: its page would be a 404", () => {
    const [row] = eventRows([event({ clientId: BOT })], ctx("en"));
    expect(row?.client).toEqual({ text: BOT, isId: true, href: undefined });
  });

  it("falls back to the raw code, the id of an unknown client and plain text for a subject with no page", () => {
    const [row] = eventRows([event({ code: "nobody.knows", clientId: "client-x", subjectType: "mystery", subjectId: "m1" })], ctx("es"));
    expect(row).toMatchObject({
      label: null,
      code: "nobody.knows",
      levelLabel: "Aviso",
      client: { text: "client-x", isId: true, href: undefined },
      subject: { typeLabel: "mystery", id: "m1", href: undefined },
    });
    const [bare] = eventRows([event({})], ctx("es"));
    expect(bare).toMatchObject({ client: null, subject: null, data: [] });
  });
});

describe("changeRows", () => {
  const href = actorFilterHref({ tab: "changes", client: CLIENT, subject: "bot", cursor: "next" });

  it("names a user by what access.userNames found and links the name to that actor's changes, from the first page", () => {
    const [row] = changeRows([change({})], ctx("es"), new Map([[USER, "Ana Pérez"]]), href);
    expect(row).toMatchObject({
      actor: { text: "Ana Pérez", href: `/activity?tab=changes&client=${CLIENT}&actor=${USER}&subject=bot` },
      label: "Bot pausado",
      code: "bot.pause",
      client: { text: "Lumbre Norte" },
      subject: { typeLabel: "Bot", href: `/bots/${BOT}` },
      fields: ["status"],
    });
    expect(row?.actor.id).toBeUndefined();
  });

  it("calls a system actor «Sistema» with its id, and a user that no longer exists «Usuario borrado» with its id", () => {
    const [system, gone] = changeRows(
      [change({ actor: { type: "system", id: "leads" } }), change({ id: 2, actor: { type: "user", id: USER } })],
      ctx("es"),
      new Map(),
      href,
    );
    expect(system?.actor).toMatchObject({ text: "Sistema", id: "leads" });
    expect(gone?.actor).toMatchObject({ text: "Usuario borrado", id: USER });
    const [english] = changeRows([change({ actor: { type: "user", id: USER } })], ctx("en"), new Map(), href);
    expect(english?.actor.text).toBe("Deleted user");
  });

  it("shows the id, and does not call anyone deleted, when the names could not be read", () => {
    const [row] = changeRows([change({})], ctx("es"), null, href);
    expect(row?.actor).toMatchObject({ text: USER });
    expect(row?.actor.id).toBeUndefined();
  });

  it("does not link the subject of a change that deletes it, and links the others", () => {
    const rows = changeRows(
      [
        change({ id: 1, change: { action: "conversation.delete", fields: [] }, subject: { type: "conversation", id: BOT, clientId: CLIENT } }),
        change({ id: 2, change: { action: "knowledge.delete_document", fields: ["document"] }, subject: { type: "knowledge_document", id: BOT, clientId: CLIENT } }),
        change({ id: 3, change: { action: "catalogue.row_delete", fields: ["row"] }, subject: { type: "catalogue", id: BOT, clientId: CLIENT } }),
        change({ id: 4, change: { action: "bot.pause", fields: [] } }),
      ],
      ctx("en"),
      new Map(),
      href,
    );
    expect(rows.map((row) => row.subject.href)).toEqual([undefined, undefined, `/knowledge/catalogue?bot=${BOT}`, `/bots/${BOT}`]);
  });

  it("gives the raw action for one with no label and no client for a change that has none", () => {
    const [row] = changeRows([change({ change: { action: "nobody.knows", fields: [] }, subject: { type: "lead", id: "x", clientId: null } })], ctx("en"), new Map(), href);
    expect(row).toMatchObject({ label: null, code: "nobody.knows", client: null, fields: [], subject: { typeLabel: "Contact", href: undefined } });
  });
});

describe("dataPairs", () => {
  it("writes key=value in the order the event holds them", () => {
    expect(dataPairs({ b: 1, a: "x", c: true, d: null })).toEqual(["b=1", "a=x", "c=true", "d=null"]);
  });
});