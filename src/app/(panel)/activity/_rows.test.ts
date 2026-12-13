import { describe, expect, it } from "vitest";

import type { AuditEntry } from "@/platform/audit";
import type { EventEntry } from "@/platform/events";

import { actorFilterHref, changeRows, dataPairs, eventRows, type RowContext } from "./_rows";

const CLIENT = "3f2a9c1e-5b7d-4e8a-9c0b-1d2e3f4a5b6c";
const BOT = "9b8a7c6d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
const USER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const at = new Date("2026-11-05T23:30:15.000Z");

const ctx = (locale: "es" | "en"): RowContext => ({ locale, clients: { [CLIENT]: "Ciclos Alameda" } });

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
    expect(row).toEqual({
      id: "1",
      time: "Nov 5, 2026, 11:30:15 PM",
      dateTime: "2026-11-05T23:30:15.000Z",
      level: "warn",
      label: "Tool call failed",
      code: "tools.call_failed",
      client: "Ciclos Alameda",
      clientHref: `/clients/${CLIENT}`,
      subject: { type: "Tool", id: BOT, href: `/bots/${CLIENT}/tools/${BOT}` },
      data: [
        { key: "botId", value: CLIENT },
        { key: "code", value: "http_502" },
        { key: "durationMs", value: "31" },
        { key: "retry", value: "false" },
        { key: "last", value: "null" },
      ],
    });
  });

  it("does not link a client that did not resolve to a name: its page would be a 404", () => {
    const [row] = eventRows([event({ clientId: BOT })], ctx("en"));
    expect(row?.client).toBe(BOT);
    expect(row?.clientHref).toBeUndefined();
  });

  it("falls back to the raw code as the label, and to plain text for a subject with no page", () => {
    const [row] = eventRows([event({ code: "nobody.knows", clientId: "client-x", subjectType: "mystery", subjectId: "m1" })], ctx("es"));
    expect(row).toMatchObject({
      label: "nobody.knows",
      code: "nobody.knows",
      client: "client-x",
      subject: { type: "mystery", id: "m1" },
    });
    expect(row?.clientHref).toBeUndefined();
    expect(row?.subject?.href).toBeUndefined();
    const [bare] = eventRows([event({})], ctx("es"));
    expect(bare?.client).toBeUndefined();
    expect(bare?.subject).toBeUndefined();
    expect(bare?.data).toEqual([]);
  });
});

const received = (id: string) => event({ id: 7, level: "error", code: "alerts.received", clientId: CLIENT, subjectType: "alert", subjectId: id, data: {} });

describe("the row of an alert", () => {
  const ALERT = "5c4b3a29-1817-4615-8413-121110090807";
  const GONE = "6d5c4b3a-2918-4716-8514-131211100908";
  const found = { [ALERT]: { source: "n8n · Orders", title: 'Node "Read sheet" failed' } };

  it("shows the alert's title, linked to its detail, over its source", () => {
    const [row] = eventRows([received(ALERT)], { ...ctx("en"), alerts: { found, deleted: "Alert deleted" } });
    expect(row?.label).toBe("Automation alert");
    expect(row?.subject).toEqual({ type: "Alert", id: ALERT, href: `/activity/alerts/${ALERT}`, name: 'Node "Read sheet" failed', meta: "n8n · Orders" });
  });

  it("says an alert that no longer exists was deleted, without a link", () => {
    const [row] = eventRows([received(GONE)], { ...ctx("es"), alerts: { found, deleted: "Alerta eliminada" } });
    expect(row?.subject).toEqual({ type: "Alerta", id: GONE, name: "Alerta eliminada", gone: true });
  });

  it("links the alert's id, and does not call it deleted, when the titles could not be read", () => {
    const [row] = eventRows([received(GONE)], { ...ctx("en"), alerts: null });
    expect(row?.subject).toEqual({ type: "Alert", id: GONE, href: `/activity/alerts/${GONE}` });
  });

  it("leaves the key of a rate-limit event as text", () => {
    const [row] = eventRows(
      [event({ code: "alerts.rate_limited", clientId: CLIENT, subjectType: "alert_key", subjectId: GONE })],
      { ...ctx("en"), alerts: { found, deleted: "Alert deleted" } },
    );
    expect(row?.subject).toEqual({ type: "Alerts key", id: GONE, href: undefined });
  });
});

describe("changeRows", () => {
  const href = actorFilterHref({ tab: "changes", client: CLIENT, subjectType: "bot", cursor: "next" });

  it("names a user by what access.userNames found and links the name to that actor's changes, from the first page", () => {
    const [row] = changeRows([change({})], ctx("es"), new Map([[USER, "Ana Pérez"]]), href);
    expect(row).toMatchObject({
      actor: { kind: "user", name: "Ana Pérez", href: `/activity?tab=changes&client=${CLIENT}&actor=${USER}&subjectType=bot` },
      label: "Bot pausado",
      code: "bot.pause",
      subject: { type: "Bot", href: `/bots/${BOT}` },
      fields: ["status"],
    });
    expect(row?.actor.id).toBeUndefined();
  });

  it("marks a system actor and a user that no longer exists, each with its id", () => {
    const [system, gone] = changeRows(
      [change({ actor: { type: "system", id: "leads" } }), change({ id: 2, actor: { type: "user", id: USER } })],
      ctx("es"),
      new Map(),
      href,
    );
    expect(system?.actor).toMatchObject({ kind: "system", id: "leads" });
    expect(gone?.actor).toMatchObject({ kind: "deleted", id: USER });
  });

  it("shows the id, and does not call anyone deleted, when the names could not be read", () => {
    const [row] = changeRows([change({})], ctx("es"), null, href);
    expect(row?.actor).toMatchObject({ kind: "user", name: USER });
    expect(row?.actor.id).toBeUndefined();
  });

  it("does not link the subject of a change that deletes it, and links the others", () => {
    const rows = changeRows(
      [
        change({ id: 1, change: { action: "conversation.delete", fields: [] }, subject: { type: "conversation", id: BOT, clientId: CLIENT } }),
        change({ id: 2, change: { action: "knowledge.delete_document", fields: ["document"] }, subject: { type: "knowledge_document", id: BOT, clientId: CLIENT } }),
        change({ id: 3, change: { action: "catalogue.row_delete", fields: ["row"] }, subject: { type: "catalogue", id: BOT, clientId: CLIENT } }),
        change({ id: 4, change: { action: "bot.pause", fields: [] } }),
        change({ id: 5, change: { action: "privacy.erase", fields: [] }, subject: { type: "lead", id: BOT, clientId: CLIENT } }),
      ],
      ctx("en"),
      new Map(),
      href,
    );
    expect(rows.map((row) => row.subject?.href)).toEqual([
      undefined,
      undefined,
      `/knowledge/catalogue?bot=${BOT}`,
      `/bots/${BOT}`,
      undefined,
    ]);
  });

  it("gives the raw action as the label for one with no label", () => {
    const [row] = changeRows([change({ change: { action: "nobody.knows", fields: [] }, subject: { type: "lead", id: "x", clientId: null } })], ctx("en"), new Map(), href);
    expect(row).toMatchObject({ label: "nobody.knows", code: "nobody.knows", fields: [], subject: { type: "Contact", href: undefined } });
  });
});

describe("dataPairs", () => {
  it("keeps the order the event holds its data in", () => {
    expect(dataPairs({ b: 1, a: "x", c: true, d: null })).toEqual([
      { key: "b", value: "1" },
      { key: "a", value: "x" },
      { key: "c", value: "true" },
      { key: "d", value: "null" },
    ]);
  });
});