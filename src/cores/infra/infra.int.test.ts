import { randomUUID } from "node:crypto";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { decrypt } from "@/platform/crypto";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";
import { listEvents, record as recordEvent } from "@/platform/events";
import type * as Events from "@/platform/events";
import { sendJob } from "@/platform/jobs";
import type * as Jobs from "@/platform/jobs";

import {
  addProjectToken,
  connectRailway,
  connection,
  dailyCost,
  disconnectRailway,
  lastSync,
  linkClient,
  priceTable,
  projects,
  projectTokens,
  refreshProjects,
  removeProjectToken,
  replaceProjectToken,
  setClientSource,
  setPrice,
  sources,
  syncedThrough,
  syncNow,
  syncRailway,
} from ".";
import { addDays, dayOf, firstOfMonth } from "./internal/days";
import { startFakeRailway, type FakeRailway, type FakeUsage } from "./internal/test-kit";

// Nothing here runs a queue: the sends are recorded, and each test runs the sync itself.
vi.mock("@/platform/jobs", async (importOriginal) => ({ ...(await importOriginal<typeof Jobs>()), sendJob: vi.fn<typeof Jobs.sendJob>(async () => "job") }));

// The real record, except where a test makes the event fail.
vi.mock("@/platform/events", async (importOriginal) => {
  const actual = await importOriginal<typeof Events>();
  return { ...actual, record: vi.fn<typeof Events.record>(actual.record) };
});

const url = inject("testDatabaseUrl");
const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

const WORKSPACE = "ws-main";
const NOW = () => new Date("2026-12-10T12:00:00Z");
const TODAY = "2026-12-10";
const shop = (id: string, name: string, services: string[]) => ({ id, name, services: services.map((service) => ({ id: service, name: service })) });
const SHOPS = [shop("proj-a", "Shop A", ["svc-a-web", "svc-a-db"]), shop("proj-b", "Shop B", ["svc-b-web", "svc-b-db"])];

let fake: FakeRailway;

beforeAll(async () => {
  fake = await startFakeRailway();
  // Read by getEnv() the first time anything asks for the configuration.
  process.env.RAILWAY_API_URL = fake.url;
  await runMigrations(url);
});

afterAll(async () => {
  await fake.close();
  await closeDb();
});

beforeEach(async () => {
  fake.reset();
  vi.mocked(sendJob).mockClear();
  waits.length = 0;
  const db = getDb();
  await db.execute(sql`truncate inf_client_links, inf_client_sources, inf_usage_daily, inf_projects, inf_connection, inf_project_tokens`);
  await db.execute(sql`delete from inf_prices where effective_from <> '1970-01-01'`);
  await db.execute(sql`delete from plt_events`);
  await db.execute(sql`delete from plt_audit_log`);
});

const waits: number[] = [];
const sleep = async (ms: number) => void waits.push(ms);
const pass = (options: { now?: () => Date } = {}) => syncRailway({ now: NOW, sleep, ...options });

const newClient = async () => (await createClient(admin, { name: `Client ${randomUUID().slice(0, 8)}` })).id;

async function connect(workspaceId = WORKSPACE) {
  if (fake.projects.length === 0) fake.projects.push(...SHOPS);
  await connectRailway(admin, { token: fake.token, workspaceId });
}

/** Makes the next pass ask for `day` only, as if everything before it were synced. */
const resumeAt = (day: string) => getDb().execute(sql`update inf_connection set synced_through = ${day}::date`);

/** Options of a pass run at noon of `day`. */
const passAt = (day: string) => ({ now: () => new Date(`${day}T12:00:00Z`) });

const use = (day: string, ...rows: Array<[string, string | null, string, number]>) =>
  fake.usage.set(
    day,
    rows.map(([projectId, serviceId, measurement, value]): FakeUsage => ({ projectId, serviceId, measurement, value })),
  );

const usageRows = async (day: string) =>
  [
    ...(await getDb().execute<{ project_id: string; service_id: string; measurement: string; quantity: string }>(
      sql`select project_id, service_id, measurement, quantity::text from inf_usage_daily where day = ${day}::date order by project_id, service_id, measurement`,
    )),
  ].map((row) => [row.project_id, row.service_id, row.measurement, row.quantity]);

const eventsOf = async () =>
  (await listEvents({ codePrefix: "infra", limit: 100 })).items.toReversed().map(({ level, code, subjectType, subjectId, data }) => ({ level, code, subjectType, subjectId, data }));

/** Until this many sessions wait for a lock. */
const waiting = (count: number) =>
  vi.waitFor(async () => {
    const [row] = await getDb().execute<{ n: number }>(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`);
    expect(row?.n).toBe(count);
  });

const auditOf = async (subject: { type: string; id: string }) => (await auditFor(subject, { limit: 50 })).items.toReversed().map((entry) => [entry.change.action, entry.change.fields]);

const fieldsOf = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(InvalidInputError);
  return (error as InvalidInputError).fields;
};

/** JSON with the name and message of an Error shown (it serializes as {}), so that a token copied into one is found. */
const text = (value: unknown) => JSON.stringify(value, (_key, item: unknown) => (item instanceof Error ? { ...item, name: item.name, message: item.message } : item));

/** A decimal text without the zeros the numeric type pads it with. */
const plain = (value: string | null) => value?.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") ?? null;

// ---------------------------------------------------------------------------------------------- connect

describe("infra: connecting Railway", () => {
  it("checks the token with the projects and a day of usage, stores it encrypted and queues the first sync", async () => {
    fake.projects.push(...SHOPS, { id: "proj-old", name: "Old", deletedAt: "2026-01-01T00:00:00Z", services: [{ id: "svc-old", name: "old", deletedAt: "2026-01-01T00:00:00Z" }] });

    await connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE });

    expect(fake.requests.map((request) => request.operation)).toEqual(["projects", "usage"]);
    expect(fake.usageDays()).toEqual([addDays(dayOf(new Date()), -1)]);
    expect(await connection(admin)).toEqual({ connected: true, workspaceId: WORKSPACE, at: null, through: null, status: "ready", errorCode: null });
    const [row] = await getDb().execute<{ token_enc: string }>(sql`select token_enc from inf_connection`);
    expect(row?.token_enc).not.toContain(fake.token);
    expect(decrypt(row?.token_enc ?? "", "inf_connection:1:token")).toBe(fake.token);
    expect(() => decrypt(row?.token_enc ?? "", "inf_connection:1:other")).toThrow("decryption failed");
    expect((await projects(admin)).map(({ projectId, name, deleted, services }) => [projectId, name, deleted, services])).toEqual([
      ["proj-old", "Old", true, [{ id: "svc-old", name: "old", deleted: true }]],
      ["proj-a", "Shop A", false, SHOPS[0]?.services.map((service) => ({ ...service, deleted: false }))],
      ["proj-b", "Shop B", false, SHOPS[1]?.services.map((service) => ({ ...service, deleted: false }))],
    ].toSorted((a, b) => String(a[1]).localeCompare(String(b[1]))));
    expect(sendJob).toHaveBeenCalledWith("infra.sync");
    expect(await auditOf({ type: "railway_connection", id: "1" })).toEqual([["infra.connect_railway", ["token", "workspaceId"]]]);
  });

  it("follows the pages of the project list", async () => {
    fake.projects.push(...Array.from({ length: 250 }, (_, index) => shop(`p${index}`, `Project ${index}`, [])));
    await connect();
    expect(fake.requests.filter((request) => request.operation === "projects")).toHaveLength(3);
    expect(await projects(admin)).toHaveLength(250);
  });

  it("keeps the names of Railway storable: no NUL or control characters, no lone surrogate, cut by characters", async () => {
    const long = `${"x".repeat(199)}😀tail`;
    fake.projects.push(
      { id: "p1", name: "A\u0000B\u0007C\n" },
      { id: "p2", name: "lone \ud800 half" },
      { id: "p3", name: long, services: [{ id: "s", name: "d\u0000e" }] },
    );

    await connect();

    const names = Object.fromEntries((await projects(admin)).map((project) => [project.projectId, project.name]));
    expect(names).toEqual({ p1: "ABC", p2: "lone \ufffd half", p3: `${"x".repeat(199)}😀` });
    expect((await projects(admin)).find((project) => project.projectId === "p3")?.services).toEqual([{ id: "s", name: "de", deleted: false }]);
  });

  it("refuses a denied token, with the code of the failure, and stores nothing", async () => {
    const bad = await fieldsOf(connectRailway(admin, { token: "not-the-right-token", workspaceId: WORKSPACE }));
    expect(bad).toEqual({ token: "graphql_unauthorized" });

    fake.answer({ status: 503, body: "down" }, 1);
    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE }))).toEqual({ token: "http_503" });

    // The projects are fine and the usage is not: the token is not good enough to be kept.
    fake.answer((request) => (request.operation === "usage" ? { body: { errors: [{ message: "boom" }] } } : undefined));
    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE }))).toEqual({ token: "graphql_error" });

    fake.answer({ body: { data: { projects: "nonsense" } } });
    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE }))).toEqual({ token: "invalid_response" });

    expect(await connection(admin)).toMatchObject({ connected: false, workspaceId: null });
    expect(await projects(admin)).toEqual([]);
    expect(await auditOf({ type: "railway_connection", id: "1" })).toEqual([]);
    expect(sendJob).not.toHaveBeenCalled();
    expect(await fieldsOf(connectRailway(admin, { token: "", workspaceId: "ws/../x" }))).toEqual({ token: "required", workspaceId: "invalid" });
  });

  it("keeps the point of the sync when it reconnects to the same workspace", async () => {
    await connect();
    await resumeAt("2026-12-08");

    await connect();
    expect(await lastSync(admin)).toMatchObject({ through: "2026-12-08" });
    expect(await auditOf({ type: "railway_connection", id: "1" })).toEqual([
      ["infra.connect_railway", ["token", "workspaceId"]],
      ["infra.connect_railway", ["token"]],
    ]);
  });

  it("refuses another workspace while a client is linked to the old one's projects, and starts over once none is", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 6]);
    await resumeAt("2026-12-09");
    await pass();
    fake.projects.splice(0, fake.projects.length, shop("proj-z", "Other workspace", []));

    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: "ws-other" }))).toEqual({ workspaceId: "workspace_has_links" });
    expect(await connection(admin)).toMatchObject({ workspaceId: WORKSPACE, through: TODAY });
    expect((await projects(admin)).map((project) => project.projectId)).toContain("proj-a");

    await linkClient(admin, { clientId: client, links: [] });
    await connect("ws-other");
    expect(await connection(admin)).toMatchObject({ workspaceId: "ws-other", through: null, status: "ready" });
    expect((await projects(admin)).map((project) => project.projectId)).toEqual(["proj-z"]);
    // What the old workspace left stays, linked to no one.
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "6.00000000"]]);
  });

  it("after a disconnect, refuses another workspace while a link would hang, and takes the same one back with its links", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    await disconnectRailway(admin);

    fake.projects.splice(0, fake.projects.length, shop("proj-z", "Other workspace", []));
    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: "ws-other" }))).toEqual({ workspaceId: "workspace_has_links" });
    expect(await connection(admin)).toMatchObject({ connected: false });
    expect((await projects(admin)).map((project) => project.projectId)).toContain("proj-a");
    expect((await sources(admin))[0]?.links).toEqual([{ projectId: "proj-a", serviceId: "" }]);

    fake.projects.splice(0, fake.projects.length, ...SHOPS);
    await connect();
    expect(await connection(admin)).toMatchObject({ connected: true, workspaceId: WORKSPACE });
    expect((await sources(admin))[0]?.links).toEqual([{ projectId: "proj-a", serviceId: "" }]);

    // Without links, any workspace is welcome after a disconnect.
    await linkClient(admin, { clientId: client, links: [] });
    await disconnectRailway(admin);
    fake.projects.splice(0, fake.projects.length, shop("proj-z", "Other workspace", []));
    await connect("ws-other");
    expect(await connection(admin)).toMatchObject({ workspaceId: "ws-other" });
  });

  it("orders a link and a new connection even with no connection row: one wins, and no link is left hanging", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await disconnectRailway(admin);
    fake.projects.splice(0, fake.projects.length, shop("proj-z", "Other workspace", []));

    const [link, reconnect] = await Promise.allSettled([
      linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] }),
      connectRailway(admin, { token: fake.token, workspaceId: "ws-other" }),
    ]);

    // The link first: the connection is refused, as the link is to a project the workspace lacks. Or the connection first:
    // the cache is replaced and the link finds no such project.
    expect([link.status, reconnect.status].toSorted()).toEqual(["fulfilled", "rejected"]);
    expect(((link.status === "rejected" ? link.reason : reconnect.status === "rejected" ? reconnect.reason : undefined) as InvalidInputError).fields).toEqual(
      link.status === "rejected" ? { "links.0.projectId": "unknown_project" } : { workspaceId: "workspace_has_links" },
    );
    expect((await sources(admin))[0]?.links).toEqual(link.status === "fulfilled" ? [{ projectId: "proj-a", serviceId: "" }] : []);
  });

  it("disconnects by deleting the token, and keeps the usage and the prices", async () => {
    await connect();
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 5]);
    await pass();
    await disconnectRailway(admin);

    expect(await connection(admin)).toMatchObject({ connected: false, workspaceId: null, status: null });
    expect(await getDb().execute(sql`select 1 from inf_connection`)).toHaveLength(0);
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "5.00000000"]]);
    expect(await priceTable(admin)).toHaveLength(5);
    expect(await pass()).toEqual({ days: 0 });
    await disconnectRailway(admin);
    expect(await auditOf({ type: "railway_connection", id: "1" })).toEqual([["infra.connect_railway", ["token", "workspaceId"]], ["infra.disconnect_railway", ["token"]]]);
  });

  it("refreshes the cache of projects, and queues a sync on demand, only while connected", async () => {
    await expect(refreshProjects(admin)).rejects.toMatchObject({ code: "not_connected" });
    await expect(syncNow(admin)).rejects.toMatchObject({ code: "not_connected" });
    await connect();
    fake.projects.push(shop("proj-c", "Shop C", ["svc-c"]));
    await refreshProjects(admin);
    expect((await projects(admin)).map((project) => project.projectId)).toContain("proj-c");
    fake.answer({ status: 500, body: {} }, 1);
    await expect(refreshProjects(admin)).rejects.toMatchObject({ code: "http_500" });
    vi.mocked(sendJob).mockClear();
    await syncNow(admin);
    expect(sendJob).toHaveBeenCalledWith("infra.sync");
  });

  it("is for the admin alone: a client scope is Forbidden in every command and read", async () => {
    const clientId = randomUUID();
    const client = asClient(clientId);
    const calls: Array<() => Promise<unknown>> = [
      () => connectRailway(client, { token: fake.token, workspaceId: WORKSPACE }),
      () => disconnectRailway(client),
      () => refreshProjects(client),
      () => syncNow(client),
      () => setClientSource(client, { clientId, kind: "railway" }),
      () => linkClient(client, { clientId, links: [] }),
      () => setPrice(client, { measurement: "CPU_USAGE", usdPerUnit: "1", effectiveFrom: TODAY }),
      () => addProjectToken(client, { token: fake.projectToken("proj-a") }),
      () => replaceProjectToken(client, { projectId: "proj-a", token: fake.projectToken("proj-a") }),
      () => removeProjectToken(client, { projectId: "proj-a" }),
      () => projectTokens(client),
      () => connection(client),
      () => projects(client),
      () => sources(client),
      () => priceTable(client),
      () => lastSync(client),
    ];
    for (const call of calls) await expect(call()).rejects.toBeInstanceOf(ForbiddenError);
    expect(fake.requests).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------- sync

// A full backfill is 40 requests and 40 transactions: well within a minute, but not within the default 5 seconds.
describe("infra: the usage sync", { timeout: 30_000 }, () => {
  it("backfills from the first day of the previous month, with the prices of 1970, one day at a time", async () => {
    await connect();
    fake.requests.length = 0;
    use("2026-11-01", ["proj-a", "svc-a-web", "CPU_USAGE", 1000]);
    use(TODAY, ["proj-a", "svc-a-web", "MEMORY_USAGE_GB", 2000], ["proj-a", null, "NETWORK_TX_GB", 2], ["proj-b", "svc-b-db", "CPU_USAGE", 3]);

    expect(await pass()).toEqual({ days: 40 });

    const days = fake.usageDays();
    expect([days.length, days[0], days.at(-1)]).toEqual([40, "2026-11-01", TODAY]);
    expect(fake.requests.every((request) => request.authorization === `Bearer ${fake.token}`)).toBe(true);
    expect(fake.requests[0]?.variables).toMatchObject({
      workspaceId: WORKSPACE,
      startDate: "2026-11-01T00:00:00.000Z",
      endDate: "2026-11-02T00:00:00.000Z",
      measurements: ["CPU_USAGE", "MEMORY_USAGE_GB", "NETWORK_TX_GB", "DISK_USAGE_GB", "BACKUP_USAGE_GB"],
    });
    expect(await usageRows("2026-11-01")).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "1000.00000000"]]);
    expect(await usageRows(TODAY)).toEqual([
      ["proj-a", "", "NETWORK_TX_GB", "2.00000000"],
      ["proj-a", "svc-a-web", "MEMORY_USAGE_GB", "2000.00000000"],
      ["proj-b", "svc-b-db", "CPU_USAGE", "3.00000000"],
    ]);
    expect(await lastSync(admin)).toMatchObject({ through: TODAY, status: "ready", errorCode: null });
    expect((await lastSync(admin)).at).toBeInstanceOf(Date);
    expect(await eventsOf()).toEqual([]);
  });

  it("resumes at the last good day after a gap of several days, rewriting that day", async () => {
    await connect();
    await resumeAt("2026-12-09");
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 10]);
    await pass();
    fake.requests.length = 0;

    // The day was partial when it was stored; four days later the sync starts from it.
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 99]);
    use("2026-12-12", ["proj-a", "svc-a-db", "DISK_USAGE_GB", 7]);
    expect(await pass({ now: () => new Date("2026-12-13T01:00:00Z") })).toEqual({ days: 5 });

    // From the day before the last one synced: Railway may complete a day after it ended.
    expect(fake.usageDays()).toEqual(["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "99.00000000"]]);
    expect(await usageRows("2026-12-12")).toEqual([["proj-a", "svc-a-db", "DISK_USAGE_GB", "7.00000000"]]);
    expect(await lastSync(admin)).toMatchObject({ through: "2026-12-13" });
  });

  it("never asks for more than 62 days, and none older than Railway keeps", async () => {
    await connect();
    await resumeAt("2026-01-01");
    fake.requests.length = 0;
    expect(await pass()).toEqual({ days: 62 });
    expect([fake.usageDays().length, fake.usageDays()[0]]).toEqual([62, "2026-10-10"]);
  });

  it("keeps what it stored when Railway fails, says so once, and resumes from the last good day", async () => {
    await connect();
    use("2026-11-02", ["proj-a", "svc-a-web", "CPU_USAGE", 1]);
    fake.requests.length = 0;
    fake.answer((request) => (String(request.variables.startDate).startsWith("2026-11-04") ? { status: 500, body: "oops" } : undefined));

    expect(await pass()).toEqual({ days: 3, failed: "http_500" });
    expect(await lastSync(admin)).toMatchObject({ through: "2026-11-03", status: "failed", errorCode: "http_500" });
    expect(await usageRows("2026-11-02")).toHaveLength(1);
    expect(await eventsOf()).toEqual([{ level: "warn", code: "infra.sync_failed", subjectType: "railway_connection", subjectId: "1", data: { code: "http_500" } }]);

    // Still failing, for another reason: the connection already says failed, and the event is not repeated.
    fake.answer({ body: { errors: [{ message: "Not Authorized" }] } });
    expect(await pass()).toEqual({ days: 0, failed: "graphql_unauthorized" });
    expect(await lastSync(admin)).toMatchObject({ through: "2026-11-03", status: "failed", errorCode: "graphql_unauthorized" });
    expect(await eventsOf()).toHaveLength(1);

    fake.reset();
    expect(await pass()).toEqual({ days: 39 });
    expect(fake.usageDays()[0]).toBe("2026-11-02");
    expect(await lastSync(admin)).toMatchObject({ through: TODAY, status: "ready", errorCode: null });

    // A later failure is a new one.
    fake.answer({ status: 502, body: "" });
    await pass();
    expect((await eventsOf()).map((event) => event.data)).toEqual([{ code: "http_500" }, { code: "http_502" }]);
  });

  it("waits out a Retry-After of up to 30 seconds once, and otherwise stops with rate_limited", async () => {
    await connect();
    await resumeAt(TODAY);
    fake.requests.length = 0;
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 4]);

    fake.answer({ status: 429, headers: { "retry-after": "7" }, body: {} }, 1);
    expect(await pass()).toEqual({ days: 2 });
    expect(waits).toEqual([7000]);
    expect(fake.usageDays()).toEqual(["2026-12-09", "2026-12-09", TODAY]);
    expect(await usageRows(TODAY)).toHaveLength(1);

    for (const headers of [{ "retry-after": "31" } as Record<string, string>, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }, {}]) {
      waits.length = 0;
      fake.requests.length = 0;
      fake.answer({ status: 429, headers, body: {} });
      expect(await pass()).toEqual({ days: 0, failed: "rate_limited" });
      expect([waits, fake.requests.length]).toEqual([[], 1]);
    }

    // A second 429 after the wait is not waited out again.
    waits.length = 0;
    fake.requests.length = 0;
    fake.answer({ status: 429, headers: { "retry-after": "1" }, body: {} });
    expect(await pass()).toEqual({ days: 0, failed: "rate_limited" });
    expect([waits, fake.requests.length]).toEqual([[1000], 2]);
    expect(await usageRows(TODAY)).toHaveLength(1);
  });

  it("ignores an unknown measurement whatever its row looks like, and tells of each once for as long as the connection lasts", async () => {
    await connect();
    await resumeAt("2026-12-09");
    for (const day of ["2026-12-08", "2026-12-09", TODAY]) {
      use(day, ["proj-a", "svc-a-web", "CPU_USAGE_2", 5], ["proj-a", "svc-a-web", "CPU_USAGE", 1], ["proj-a", "svc-a-web", "not a name!", 1], ["proj-b", null, "NETWORK_TX_GB", 1]);
    }
    // The row of a new measurement may be anything: a negative value, a tag outside the alphabet, no project.
    fake.usage.get(TODAY)?.push(
      { projectId: null, serviceId: "svc-x", measurement: "CPU_USAGE", value: 50 },
      { projectId: "bad id!", serviceId: "bad/id", measurement: "NETWORK_RX_GB", value: -3 },
      { projectId: "proj-a", serviceId: null, measurement: "x".repeat(300), value: 1e30 },
    );

    expect(await pass()).toEqual({ days: 3 });

    expect(await usageRows(TODAY)).toEqual([
      ["proj-a", "svc-a-web", "CPU_USAGE", "1.00000000"],
      ["proj-b", "", "NETWORK_TX_GB", "1.00000000"],
    ]);
    // Every measurement of odd shape shares one event with no name.
    const told = (await eventsOf()).map((event) => [event.code, event.data]);
    expect(told).toHaveLength(3);
    expect(told).toEqual(expect.arrayContaining([["infra.unknown_measurement", { measurement: "CPU_USAGE_2" }], ["infra.unknown_measurement", { measurement: "NETWORK_RX_GB" }], ["infra.unknown_measurement", {}]]));
    expect(await lastSync(admin)).toMatchObject({ status: "ready" });

    // The next pass tells nothing again.
    expect(await pass()).toEqual({ days: 2 });
    expect(await eventsOf()).toHaveLength(3);
  });

  it("does not leave a measurement marked as told when its event could not be written", async () => {
    await connect();
    await resumeAt("2026-12-09");
    use(TODAY, ["proj-a", "svc-a-web", "NEW_MEASURE", 1]);
    vi.mocked(recordEvent).mockResolvedValueOnce(false);

    expect(await pass()).toEqual({ days: 3 });
    expect(await eventsOf()).toEqual([]);
    expect(await pass()).toEqual({ days: 2 });
    expect((await eventsOf()).map((event) => event.data)).toEqual([{ measurement: "NEW_MEASURE" }]);
    expect(await pass()).toEqual({ days: 2 });
    expect(await eventsOf()).toHaveLength(1);
  });

  it("tells of at most 10 unknown measurements a pass, and of the rest on the next", async () => {
    await connect();
    await resumeAt("2026-12-09");
    const names = Array.from({ length: 15 }, (_, index) => `NEW_MEASURE_${String(index).padStart(2, "0")}`);
    use(TODAY, ...names.map((name): [string, string, string, number] => ["proj-a", "svc-a-web", name, 1]));

    await pass();
    expect(await eventsOf()).toHaveLength(10);
    await pass();
    expect((await eventsOf()).map((event) => event.data.measurement).toSorted()).toEqual(names);
    await pass();
    expect(await eventsOf()).toHaveLength(15);
  });

  it("stops at a quantity out of range, in a row or in the sum of its rows, and stores nothing of that day", async () => {
    await connect();
    await resumeAt("2026-12-09");
    for (const rows of [
      [["proj-a", "svc-a-web", "CPU_USAGE", 1e12]],
      [["proj-a", "svc-a-web", "CPU_USAGE", 6e10], ["proj-a", "svc-a-web", "CPU_USAGE", 6e10]],
      [["proj-a", "svc-a-web", "CPU_USAGE", -1]],
    ] as Array<Array<[string, string, string, number]>>) {
      use(TODAY, ...rows);
      expect(await pass()).toEqual({ days: 2, failed: "invalid_response" });
      expect(await usageRows(TODAY)).toEqual([]);
      expect(await lastSync(admin)).toMatchObject({ through: "2026-12-09", status: "failed", errorCode: "invalid_response" });
    }
    expect(await eventsOf()).toHaveLength(1);

    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 1e11]);
    expect(await pass()).toEqual({ days: 3 });
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "100000000000.00000000"]]);
    expect(await lastSync(admin)).toMatchObject({ status: "ready", errorCode: null });
  });

  it("fails a token it cannot decrypt with its own code, once", async () => {
    await connect();
    await getDb().execute(sql`update inf_connection set token_enc = 'v1:garbage'`);
    expect(await pass()).toEqual({ days: 0, failed: "token_unreadable" });
    expect(await pass()).toEqual({ days: 0, failed: "token_unreadable" });
    expect(await lastSync(admin)).toMatchObject({ status: "failed", errorCode: "token_unreadable" });
    expect(await eventsOf()).toHaveLength(1);
    expect(fake.requests.filter((request) => request.operation === "usage")).toHaveLength(1);
  });

  it("sums the rows of a day that share project, service and measurement", async () => {
    await connect();
    await resumeAt(TODAY);
    use(TODAY, ["proj-a", null, "CPU_USAGE", 1.5], ["proj-a", null, "CPU_USAGE", 2.25]);
    await pass();
    expect(await usageRows(TODAY)).toEqual([["proj-a", "", "CPU_USAGE", "3.75000000"]]);
  });

  it("does nothing without a connection, and two passes at once leave one consistent set of rows", async () => {
    expect(await pass()).toEqual({ days: 0 });
    expect(fake.requests).toEqual([]);

    await connect();
    await resumeAt("2026-12-08");
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 8]);
    const both = await Promise.all([pass(), pass()]);
    expect(both).toEqual([{ days: 4 }, { days: 4 }]);
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "8.00000000"]]);
  });

  it("writes nothing it read for a connection that was removed or changed to another workspace meanwhile", async () => {
    await connect();
    await resumeAt(TODAY);
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 8]);

    fake.answer(async () => {
      await connect("ws-other");
      return undefined;
    }, 1);
    expect(await pass()).toEqual({ days: 0 });
    expect(await usageRows(TODAY)).toEqual([]);
    expect(await lastSync(admin)).toMatchObject({ through: null, status: "ready" });

    fake.answer(async () => {
      await disconnectRailway(admin);
      return undefined;
    }, 1);
    expect(await pass({ now: NOW })).toEqual({ days: 0 });
    expect(await usageRows(TODAY)).toEqual([]);
    expect(await getDb().execute(sql`select 1 from inf_connection`)).toHaveLength(0);
    expect(await eventsOf()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------- sources and links

describe("infra: where a client's cost comes from", () => {
  it("takes a manual amount in EUR or USD as text, and says what changed without saying the amount", async () => {
    const [a, b] = [await newClient(), await newClient()];
    await setClientSource(admin, { clientId: a, kind: "manual", manualAmount: "49.9", manualCurrency: "EUR" });
    await setClientSource(admin, { clientId: b, kind: "manual", manualAmount: "007.5", manualCurrency: "USD" });
    await setClientSource(admin, { clientId: a, kind: "manual", manualAmount: "49.90", manualCurrency: "EUR" });
    await setClientSource(admin, { clientId: a, kind: "manual", manualAmount: "50", manualCurrency: "EUR" });

    expect((await sources(admin)).map(({ clientId, kind, manualAmount, manualCurrency, links }) => [clientId, kind, manualAmount, manualCurrency, links])).toEqual(
      [[a, "manual", "50.00", "EUR", []], [b, "manual", "7.50", "USD", []]].toSorted((x, y) => String(x[0]).localeCompare(String(y[0]))),
    );
    expect(await auditOf({ type: "infra_client", id: a })).toEqual([
      ["infra.set_client_source", ["kind", "manualAmount", "manualCurrency"]],
      ["infra.set_client_source", ["manualAmount"]],
    ]);
    // A digit pair can turn up in an id or a date; a decimal amount cannot.
    expect(JSON.stringify(await auditFor({ type: "infra_client", id: a }, { limit: 10 }))).not.toMatch(/49\.9|50\.00|EUR/);
  });

  it("drops the links of a client that goes to a manual amount, so they no longer hold their projects", async () => {
    await connect();
    const [a, b] = [await newClient(), await newClient()];
    for (const client of [a, b]) await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: a, links: [{ projectId: "proj-a" }] });

    await setClientSource(admin, { clientId: a, kind: "manual", manualAmount: "10", manualCurrency: "USD" });

    expect((await sources(admin)).find((source) => source.clientId === a)).toMatchObject({ kind: "manual", links: [] });
    expect(await auditOf({ type: "infra_client", id: a })).toEqual([
      ["infra.set_client_source", ["kind", "manualAmount", "manualCurrency"]],
      ["infra.link_client", ["links"]],
      ["infra.set_client_source", ["kind", "manualAmount", "manualCurrency", "links"]],
    ]);
    // The project is free for another client.
    await linkClient(admin, { clientId: b, links: [{ projectId: "proj-a" }] });
  });

  it("validates the source: the fields of each kind, the amount as a decimal text, and an existing client", async () => {
    const client = await newClient();
    const manual = { clientId: client, kind: "manual" as const };
    expect(await fieldsOf(setClientSource(admin, manual))).toEqual({ manualAmount: "required", manualCurrency: "required" });
    expect(await fieldsOf(setClientSource(admin, { ...manual, manualAmount: "12.345", manualCurrency: "EUR" }))).toEqual({ manualAmount: "invalid" });
    expect(await fieldsOf(setClientSource(admin, { ...manual, manualAmount: "-1", manualCurrency: "EUR" }))).toEqual({ manualAmount: "invalid" });
    expect(await fieldsOf(setClientSource(admin, { ...manual, manualAmount: "1", manualCurrency: "GBP" as "EUR" }))).toEqual({ manualCurrency: "invalid" });
    expect(await fieldsOf(setClientSource(admin, { clientId: client, kind: "railway", manualAmount: "1" }))).toEqual({ manualAmount: "unexpected" });
    await expect(setClientSource(admin, { clientId: randomUUID(), kind: "railway" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(setClientSource(admin, { clientId: "nope", kind: "railway" })).rejects.toBeInstanceOf(NotFoundError);
    expect(await sources(admin)).toEqual([]);
  });

  it("links a client to whole projects and to services, and replaces the links on each call", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });

    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }, { projectId: "proj-b", serviceId: "svc-b-web" }] });
    expect((await sources(admin))[0]?.links).toEqual([
      { projectId: "proj-a", serviceId: "" },
      { projectId: "proj-b", serviceId: "svc-b-web" },
    ]);

    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-b", serviceId: "svc-b-db" }] });
    expect((await sources(admin))[0]?.links).toEqual([{ projectId: "proj-b", serviceId: "svc-b-db" }]);
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-b", serviceId: "svc-b-db" }] });
    expect(await auditOf({ type: "infra_client", id: client })).toEqual([
      ["infra.set_client_source", ["kind", "manualAmount", "manualCurrency"]],
      ["infra.link_client", ["links"]],
      ["infra.link_client", ["links"]],
    ]);

    await linkClient(admin, { clientId: client, links: [] });
    expect((await sources(admin))[0]?.links).toEqual([]);
  });

  it("never lets a project or a service be billed twice", async () => {
    await connect();
    const [a, b] = [await newClient(), await newClient()];
    for (const client of [a, b]) await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: a, links: [{ projectId: "proj-a" }] });

    // A project whole excludes its services, for another client...
    expect(await fieldsOf(linkClient(admin, { clientId: b, links: [{ projectId: "proj-a", serviceId: "svc-a-web" }] }))).toEqual({ "links.0.projectId": "project_taken" });
    expect(await fieldsOf(linkClient(admin, { clientId: b, links: [{ projectId: "proj-a" }] }))).toEqual({ "links.0.projectId": "project_taken" });
    // ...and the reverse.
    await linkClient(admin, { clientId: a, links: [{ projectId: "proj-b", serviceId: "svc-b-web" }] });
    expect(await fieldsOf(linkClient(admin, { clientId: b, links: [{ projectId: "proj-b" }] }))).toEqual({ "links.0.projectId": "project_taken" });
    // A service goes to one client.
    expect(await fieldsOf(linkClient(admin, { clientId: b, links: [{ projectId: "proj-b", serviceId: "svc-b-web" }] }))).toEqual({ "links.0.serviceId": "service_taken" });
    // Another service of the same project is free.
    await linkClient(admin, { clientId: b, links: [{ projectId: "proj-b", serviceId: "svc-b-db" }] });

    // Within a call: a repeat, and a project both whole and by service (which would count the service twice).
    expect(await fieldsOf(linkClient(admin, { clientId: b, links: [{ projectId: "proj-a" }, { projectId: "proj-a" }] }))).toEqual({ "links.1.projectId": "duplicate" });
    expect(await fieldsOf(linkClient(admin, { clientId: a, links: [{ projectId: "proj-a" }, { projectId: "proj-a", serviceId: "svc-a-db" }] }))).toEqual({
      "links.0.projectId": "mixed",
      "links.1.projectId": "mixed",
    });
    // What failed changed nothing.
    expect(
      (await sources(admin)).flatMap((source) => source.links.map((link) => [source.clientId === a ? "a" : "b", link.projectId, link.serviceId])).toSorted(),
    ).toEqual([
      ["a", "proj-b", "svc-b-web"],
      ["b", "proj-b", "svc-b-db"],
    ]);
  });

  it("orders two links made at once: the second sees the first", async () => {
    await connect();
    const [a, b] = [await newClient(), await newClient()];
    for (const client of [a, b]) await setClientSource(admin, { clientId: client, kind: "railway" });

    const sameService = await Promise.allSettled([
      linkClient(admin, { clientId: a, links: [{ projectId: "proj-a", serviceId: "svc-a-web" }] }),
      linkClient(admin, { clientId: b, links: [{ projectId: "proj-a", serviceId: "svc-a-web" }] }),
    ]);
    expect(sameService.map((outcome) => outcome.status).toSorted()).toEqual(["fulfilled", "rejected"]);

    const wholeAndService = await Promise.allSettled([
      linkClient(admin, { clientId: a, links: [{ projectId: "proj-b" }] }),
      linkClient(admin, { clientId: b, links: [{ projectId: "proj-b", serviceId: "svc-b-db" }] }),
    ]);
    expect(wholeAndService.map((outcome) => outcome.status).toSorted()).toEqual(["fulfilled", "rejected"]);
    const rejected = [...sameService, ...wholeAndService].filter((outcome) => outcome.status === "rejected");
    expect(rejected.every((outcome) => outcome.reason instanceof InvalidInputError)).toBe(true);
    // Nothing is linked twice.
    const links = (await sources(admin)).flatMap((source) => source.links.map((link) => `${link.projectId}/${link.serviceId}`));
    expect(new Set(links).size).toBe(links.length);
  });

  it("does not trip over a refresh of the cache made at the same time: no deadlock, no unknown project", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    for (let round = 0; round < 6; round++) {
      const outcomes = await Promise.allSettled([refreshProjects(admin), linkClient(admin, { clientId: client, links: [{ projectId: round % 2 ? "proj-a" : "proj-b" }] }), refreshProjects(admin)]);
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
    }
  });

  it("links only what the cache knows, and only for a client whose source is Railway", async () => {
    await connect();
    const client = await newClient();
    expect(await fieldsOf(linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] }))).toEqual({ source: "not_railway" });
    await setClientSource(admin, { clientId: client, kind: "manual", manualAmount: "1", manualCurrency: "EUR" });
    expect(await fieldsOf(linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] }))).toEqual({ source: "not_railway" });

    await setClientSource(admin, { clientId: client, kind: "railway" });
    expect(await fieldsOf(linkClient(admin, { clientId: client, links: [{ projectId: "ghost" }, { projectId: "proj-a", serviceId: "ghost-svc" }] }))).toEqual({
      "links.0.projectId": "unknown_project",
      "links.1.serviceId": "unknown_service",
    });
    await expect(linkClient(admin, { clientId: randomUUID(), links: [] })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps what the client already has linked when Railway no longer lists it, and takes nothing new that is unknown", async () => {
    await connect();
    const [client, other] = [await newClient(), await newClient()];
    for (const id of [client, other]) await setClientSource(admin, { clientId: id, kind: "railway" });
    const gone = [{ projectId: "proj-a", serviceId: "svc-a-web" }, { projectId: "proj-b" }];
    await linkClient(admin, { clientId: client, links: gone });
    // Railway drops the service from its project, and the other project altogether.
    await getDb().execute(sql`update inf_projects set services = '[{"id":"svc-new","name":"new","deleted":false}]'::jsonb where project_id = 'proj-a'`);
    await getDb().execute(sql`delete from inf_projects where project_id = 'proj-b'`);

    await linkClient(admin, { clientId: client, links: gone });
    await linkClient(admin, { clientId: client, links: [...gone, { projectId: "proj-a", serviceId: "svc-new" }] });
    expect((await sources(admin)).find((source) => source.clientId === client)?.links).toEqual([
      { projectId: "proj-a", serviceId: "svc-a-web" },
      { projectId: "proj-a", serviceId: "svc-new" },
      { projectId: "proj-b", serviceId: "" },
    ]);

    expect(await fieldsOf(linkClient(admin, { clientId: other, links: gone }))).toEqual({
      "links.0.serviceId": "unknown_service",
      "links.1.projectId": "unknown_project",
    });
    expect(await fieldsOf(linkClient(admin, { clientId: other, links: [{ projectId: "proj-a" }] }))).toEqual({ "links.0.projectId": "project_taken" });
  });
});

// ---------------------------------------------------------------------------------------------- prices

describe("infra: the price table", () => {
  it("starts with the published prices, to the 12th decimal, in force since 1970", async () => {
    expect(await priceTable(admin)).toEqual([
      { measurement: "BACKUP_USAGE_GB", usdPerUnit: "0.000003472222", effectiveFrom: "1970-01-01" },
      { measurement: "CPU_USAGE", usdPerUnit: "0.000462962963", effectiveFrom: "1970-01-01" },
      { measurement: "DISK_USAGE_GB", usdPerUnit: "0.000003472222", effectiveFrom: "1970-01-01" },
      { measurement: "MEMORY_USAGE_GB", usdPerUnit: "0.000231481481", effectiveFrom: "1970-01-01" },
      { measurement: "NETWORK_TX_GB", usdPerUnit: "0.050000000000", effectiveFrom: "1970-01-01" },
    ]);
  });

  it("takes a price from a date on, never in a month that is over, and never as a number", async () => {
    const month = firstOfMonth(dayOf(new Date()));
    await setPrice(admin, { measurement: "CPU_USAGE", usdPerUnit: "0.001", effectiveFrom: month });
    await setPrice(admin, { measurement: "CPU_USAGE", usdPerUnit: "0.002", effectiveFrom: month });
    await setPrice(admin, { measurement: "NETWORK_TX_GB", usdPerUnit: "0.123456789012", effectiveFrom: addDays(month, 40) });
    expect((await priceTable(admin)).filter((price) => price.effectiveFrom !== "1970-01-01").map((price) => [price.measurement, price.usdPerUnit, price.effectiveFrom])).toEqual([
      ["CPU_USAGE", "0.002000000000", month],
      ["NETWORK_TX_GB", "0.123456789012", addDays(month, 40)],
    ]);
    expect(await auditOf({ type: "infra_price", id: "CPU_USAGE" })).toEqual([["infra.set_price", ["usdPerUnit", "effectiveFrom"]], ["infra.set_price", ["usdPerUnit", "effectiveFrom"]]]);

    const price = { measurement: "CPU_USAGE" as const, usdPerUnit: "1" };
    expect(await fieldsOf(setPrice(admin, { ...price, effectiveFrom: addDays(month, -1) }))).toEqual({ effectiveFrom: "past_month" });
    expect(await fieldsOf(setPrice(admin, { ...price, effectiveFrom: "1970-01-01" }))).toEqual({ effectiveFrom: "past_month" });
    expect(await fieldsOf(setPrice(admin, { ...price, effectiveFrom: "2026-02-30" }))).toEqual({ effectiveFrom: "invalid" });
    expect(await fieldsOf(setPrice(admin, { ...price, effectiveFrom: month, usdPerUnit: "0.0000000000001" }))).toEqual({ usdPerUnit: "invalid" });
    expect(await fieldsOf(setPrice(admin, { ...price, effectiveFrom: month, usdPerUnit: "-1" }))).toEqual({ usdPerUnit: "invalid" });
    expect(await fieldsOf(setPrice(admin, { measurement: "CPU_LIMIT" as "CPU_USAGE", usdPerUnit: "1", effectiveFrom: month }))).toEqual({ measurement: "invalid" });
  });
});

// ---------------------------------------------------------------------------------------------- syncedThrough

describe("infra.syncedThrough: what billing reads before closing a month", () => {
  it("is the last day a sync stored, and null before any", async () => {
    expect(await syncedThrough()).toBeNull();
    await connect();
    expect(await syncedThrough()).toBeNull();
    await pass();
    expect(await syncedThrough()).toBe(TODAY);
  });
});

// ---------------------------------------------------------------------------------------------- dailyCost

describe("infra.dailyCost: what billing reads", () => {
  it("values each client's usage with the price in force that day, and counts what each link covers", async () => {
    await connect();
    const [a, b, manual, none] = [await newClient(), await newClient(), await newClient(), await newClient()];
    for (const client of [a, b]) await setClientSource(admin, { clientId: client, kind: "railway" });
    await setClientSource(admin, { clientId: manual, kind: "manual", manualAmount: "49.90", manualCurrency: "EUR" });
    // A whole project and a service of another one.
    await linkClient(admin, { clientId: a, links: [{ projectId: "proj-a" }] });
    await linkClient(admin, { clientId: b, links: [{ projectId: "proj-b", serviceId: "svc-b-web" }] });

    use("2026-11-03", ["proj-a", "svc-a-web", "CPU_USAGE", 1000], ["proj-a", "svc-a-web", "MEMORY_USAGE_GB", 2000], ["proj-a", "svc-a-db", "DISK_USAGE_GB", 1000], ["proj-a", "svc-a-db", "NETWORK_TX_GB", 10], ["proj-a", null, "NETWORK_TX_GB", 2], ["proj-b", "svc-b-web", "CPU_USAGE", 1000], ["proj-b", "svc-b-db", "CPU_USAGE", 1000]);
    use("2026-11-04", ["proj-b", "svc-b-web", "CPU_USAGE", 500]);
    await resumeAt("2026-11-03");
    await pass();

    const result = await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [a, b, manual, none] });

    expect(result.map((entry) => entry.clientId)).toEqual([a, b, manual, none]);
    expect(result[0]).toMatchObject({ source: "railway" });
    const daysOf = (index: number) => (result[index]?.source === "railway" ? result[index].days.map((day) => [day.day, plain(day.usd)]) : null);
    // 1000 × 0.000462962963 + 2000 × 0.000231481481 + 1000 × 0.000003472222 + 12 × 0.05
    expect(daysOf(0)).toEqual([["2026-11-03", "1.529398147"]]);
    expect(daysOf(1)).toEqual([["2026-11-03", "0.462962963"], ["2026-11-04", "0.2314814815"]]);
    expect(result[2]).toEqual({ clientId: manual, source: "manual", amount: "49.90", currency: "EUR" });
    expect(result[3]).toEqual({ clientId: none, source: "none" });
    // The range is read as given.
    expect(daysOf(1)?.length).toBe(2);
    expect((await dailyCost({ from: "2026-11-04", to: "2026-11-04", clientIds: [b] }))[0]).toMatchObject({ days: [{ day: "2026-11-04" }] });
    expect(await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [] })).toEqual([]);
  });

  it("answers none for a client whose source is Railway and who has nothing linked yet, never a cost of 0", async () => {
    await connect();
    const [empty, linked] = [await newClient(), await newClient()];
    for (const client of [empty, linked]) await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: linked, links: [{ projectId: "proj-a" }] });

    expect(await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [empty, linked] })).toEqual([
      { clientId: empty, source: "none" },
      { clientId: linked, source: "railway", coveredFrom: null, days: [] },
    ]);
  });

  it("covers every day from where the connection's sync started, with no holes", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    const coveredFrom = async () => {
      const [entry] = await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [client] });
      return entry?.source === "railway" ? entry.coveredFrom : undefined;
    };

    // The first pass asks from the first day of the previous month, whether or not anything was used then.
    expect(await coveredFrom()).toBeNull();
    use("2026-11-20", ["proj-a", "svc-a-web", "CPU_USAGE", 1]);
    await pass();
    expect(await coveredFrom()).toBe("2026-11-01");
    await pass(passAt("2026-12-11"));
    expect(await coveredFrom()).toBe("2026-11-01");

    // A new token for the same workspace reads on from where it was.
    await connect();
    expect(await coveredFrom()).toBe("2026-11-01");

    // Disconnected and connected again months later: the days in between were never read, though November is stored.
    await disconnectRailway(admin);
    expect(await coveredFrom()).toBeNull();
    await connect();
    expect(await coveredFrom()).toBeNull();
    await pass(passAt("2027-03-10"));
    expect(await coveredFrom()).toBe("2027-02-01");
  });

  it("starts the coverage again after a gap too long to read back", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    const coveredFrom = async () => {
      const [entry] = await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [client] });
      return entry?.source === "railway" ? entry.coveredFrom : undefined;
    };
    await pass();

    // 61 days after the last one stored, that day can still be read again: no hole.
    await pass(passAt("2027-02-09"));
    expect(await coveredFrom()).toBe("2026-11-01");
    // 62 days after 2027-02-09 it cannot: the pass starts at 2027-02-10, and so does the coverage.
    await pass(passAt("2027-04-12"));
    expect(await coveredFrom()).toBe("2027-02-10");
    await pass(passAt("2027-04-13"));
    expect(await coveredFrom()).toBe("2027-02-10");
  });

  it("starts the coverage over for another workspace", async () => {
    await connect();
    const client = await newClient();
    await pass();
    await connectRailway(admin, { token: fake.token, workspaceId: "ws-other" });
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });

    const [entry] = await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [client] });
    expect(entry).toMatchObject({ source: "railway", coveredFrom: null });
  });

  it("marks a day without a price in force for a measurement it used as unpriced, never as 0, and follows a price from a date on", async () => {
    await connect();
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    const month = firstOfMonth(dayOf(new Date()));
    const before = addDays(month, -1);
    await setPrice(admin, { measurement: "CPU_USAGE", usdPerUnit: "0.001", effectiveFrom: month });
    // The table starts in 1970: the last day before it has no price at all.
    await getDb().execute(sql`insert into inf_usage_daily (day, project_id, service_id, measurement, quantity) values
      ('1969-12-31', 'proj-a', 'svc-a-web', 'CPU_USAGE', 1000), (${before}::date, 'proj-a', 'svc-a-web', 'CPU_USAGE', 1000), (${month}::date, 'proj-a', 'svc-a-web', 'CPU_USAGE', 1000)`);

    const daysOf = async (from: string, to: string) => {
      const [entry] = await dailyCost({ from, to, clientIds: [client] });
      return entry?.source === "railway" ? entry.days.map((day) => [day.day, plain(day.usd)]) : null;
    };

    expect(await daysOf("1969-12-31", "1969-12-31")).toEqual([["1969-12-31", null]]);

    // A day with one measurement priced and another not is unpriced, not the cost of the one that has a price.
    const mixed = addDays(before, -1);
    await getDb().execute(sql`insert into inf_usage_daily (day, project_id, service_id, measurement, quantity) values
      (${mixed}::date, 'proj-a', 'svc-a-web', 'CPU_USAGE', 1000), (${mixed}::date, 'proj-a', 'svc-a-web', 'NETWORK_TX_GB', 1)`);
    try {
      await getDb().execute(sql`delete from inf_prices where measurement = 'NETWORK_TX_GB'`);
      expect(await daysOf(mixed, mixed)).toEqual([[mixed, null]]);
    } finally {
      await getDb().execute(sql`insert into inf_prices values ('NETWORK_TX_GB', '0.05', '1970-01-01')`);
    }
    // 1000 × 0.000462962963 + 1 × 0.05
    expect(await daysOf(mixed, mixed)).toEqual([[mixed, "0.512962963"]]);
    // 1000 × the 1970 price before the month, 1000 × 0.001 from its first day.
    expect(await daysOf(before, month)).toEqual([
      [before, "0.462962963"],
      [month, "1"],
    ]);
  });

  it("rejects a range that is not one, and a malformed client id", async () => {
    const [id] = [randomUUID()];
    await expect(dailyCost({ from: "2026-11-05", to: "2026-11-01", clientIds: [id] })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(dailyCost({ from: "2025-01-01", to: "2026-12-31", clientIds: [id] })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(dailyCost({ from: "2026-13-01", to: "2026-13-02", clientIds: [id] })).rejects.toBeInstanceOf(InvalidInputError);
    await expect(dailyCost({ from: "2026-11-01", to: "2026-11-02", clientIds: ["x'; drop table inf_usage_daily; --"] })).rejects.toBeInstanceOf(InvalidInputError);
  });
});

// ---------------------------------------------------------------------------------------------- project tokens

/** Adds a token of the project (one of SHOPS unless the test set others) and answers it. */
async function addToken(projectId: string, environmentId?: string) {
  if (fake.projects.length === 0) fake.projects.push(...SHOPS);
  const token = fake.projectToken(projectId, environmentId);
  await addProjectToken(admin, { token });
  return token;
}

/** Makes the next pass of each token ask from `day` on, as if everything before it were synced. */
const resumeTokensAt = (day: string) => getDb().execute(sql`update inf_project_tokens set synced_through = ${day}::date`);

const YESTERDAY = () => addDays(dayOf(new Date()), -1);

describe("infra: project tokens instead of a workspace token", { timeout: 30_000 }, () => {
  it("checks a project token as it will be used, stores it encrypted for its project and caches the project", async () => {
    fake.projects.push(...SHOPS);
    const token = fake.projectToken("proj-a");

    await addProjectToken(admin, { token });

    expect(fake.requests.map((request) => request.operation)).toEqual(["projectToken", "usage", "environment", "project"]);
    expect(fake.requests.every((request) => request.projectToken === token && request.authorization === undefined)).toBe(true);
    expect(fake.requests[1]?.variables).toMatchObject({ projectId: "proj-a", startDate: `${YESTERDAY()}T00:00:00.000Z` });
    expect(fake.requests[1]?.variables).not.toHaveProperty("workspaceId");
    expect(await projectTokens(admin)).toEqual([
      { projectId: "proj-a", environmentId: "env-proj-a", environmentName: null, name: "Shop A", status: "ready", errorCode: null, through: null, at: null },
    ]);
    const [row] = await getDb().execute<{ token_enc: string }>(sql`select token_enc from inf_project_tokens`);
    expect(decrypt(row?.token_enc ?? "", "inf_project_tokens:proj-a:token")).toBe(token);
    expect(() => decrypt(row?.token_enc ?? "", "inf_project_tokens:proj-b:token")).toThrow("decryption failed");
    expect((await projects(admin)).map(({ projectId, name, services }) => [projectId, name, services.map((service) => service.id)])).toEqual([["proj-a", "Shop A", ["svc-a-web", "svc-a-db"]]]);
    expect(await connection(admin)).toEqual({ connected: true, workspaceId: null, at: null, through: null, status: "ready", errorCode: null });
    expect(sendJob).toHaveBeenCalledWith("infra.sync");
    expect(await auditOf({ type: "railway_project_token", id: "proj-a" })).toEqual([["infra.add_project_token", ["token"]]]);
  });

  it("stores the environment's name Railway gives, and the token without one when Railway does not give it (INF-D11)", async () => {
    fake.projects.push(...SHOPS);
    fake.environments.set("env-production", "production");
    await addProjectToken(admin, { token: fake.projectToken("proj-a", "env-production") });
    expect(fake.requests.find((request) => request.operation === "environment")?.variables).toEqual({ id: "env-production" });
    expect(await projectTokens(admin)).toMatchObject([{ projectId: "proj-a", environmentId: "env-production", environmentName: "production" }]);

    // Refused, or failing for another reason: the token is checked and kept all the same, with no name.
    fake.answer((request) => (request.operation === "environment" ? { status: 500, body: {} } : undefined));
    await addProjectToken(admin, { token: fake.projectToken("proj-b", "env-staging") });
    fake.answer(() => undefined, 0);
    await addProjectToken(admin, { token: fake.projectToken("proj-a", "env-unnamed") });
    expect((await projectTokens(admin)).map((token) => [token.projectId, token.environmentId, token.environmentName])).toEqual([
      ["proj-a", "env-unnamed", null],
      ["proj-b", "env-staging", null],
    ]);
  });

  it("caches the project by its id and the services of the day's usage when the token may not read it", async () => {
    fake.projects.push(...SHOPS);
    fake.projectReadable = false;
    use(YESTERDAY(), ["proj-a", "svc-a-web", "CPU_USAGE", 1], ["proj-a", null, "NETWORK_TX_GB", 1], ["proj-a", "svc-a-web", "MEMORY_USAGE_GB", 1]);

    await addProjectToken(admin, { token: fake.projectToken("proj-a") });

    expect(await projects(admin)).toMatchObject([{ projectId: "proj-a", name: "proj-a", deleted: false, services: [{ id: "svc-a-web", name: "svc-a-web", deleted: false }] }]);
    expect(await projectTokens(admin)).toMatchObject([{ projectId: "proj-a", name: "proj-a" }]);

    // Another error when reading the project is not a refusal to fall back on: the token is not kept.
    fake.answer((request) => (request.operation === "project" ? { body: { errors: [{ message: "boom" }] } } : undefined));
    expect(await fieldsOf(addProjectToken(admin, { token: fake.projectToken("proj-b") }))).toEqual({ token: "graphql_error" });
    expect((await projectTokens(admin)).map((token) => token.projectId)).toEqual(["proj-a"]);
  });

  it("adds to the services of a project it could not read, from a new token and from the sync, and removes or renames nothing", async () => {
    fake.projects.push(...SHOPS);
    fake.projectReadable = false;
    use(YESTERDAY(), ["proj-a", "svc-a-web", "CPU_USAGE", 1]);
    await addProjectToken(admin, { token: fake.projectToken("proj-a") });
    const servicesOf = async () => (await projects(admin)).map((project) => [project.name, project.services.map((service) => service.id)]);
    expect(await servicesOf()).toEqual([["proj-a", ["svc-a-web"]]]);

    // A new token whose day shows another service: it joins, and the one known before stays.
    use(YESTERDAY(), ["proj-a", "svc-a-db", "CPU_USAGE", 1]);
    await replaceProjectToken(admin, { projectId: "proj-a", token: fake.projectToken("proj-a") });
    expect(await servicesOf()).toEqual([["proj-a", ["svc-a-web", "svc-a-db"]]]);

    // The sync adds the services it sees in the project's usage, by id.
    await resumeTokensAt(TODAY);
    use(TODAY, ["proj-a", "svc-a-new", "CPU_USAGE", 1], ["proj-a", null, "NETWORK_TX_GB", 1]);
    await pass();
    expect((await projects(admin))[0]?.services).toEqual([
      { id: "svc-a-web", name: "svc-a-web", deleted: false },
      { id: "svc-a-db", name: "svc-a-db", deleted: false },
      { id: "svc-a-new", name: "svc-a-new", deleted: false },
    ]);

    // A name read once is not taken back by a token that cannot read it.
    fake.projectReadable = true;
    await addProjectToken(admin, { token: fake.projectToken("proj-a") });
    fake.projectReadable = false;
    use(YESTERDAY(), ["proj-a", "svc-a-other", "CPU_USAGE", 1]);
    await addProjectToken(admin, { token: fake.projectToken("proj-a") });
    expect(await servicesOf()).toEqual([["Shop A", ["svc-a-web", "svc-a-db", "svc-a-other"]]]);
  });

  it("refuses a token Railway refuses, with the code of the failure, and stores nothing", async () => {
    fake.projects.push(...SHOPS);
    expect(await fieldsOf(addProjectToken(admin, { token: "rw-not-a-project-token-0123" }))).toEqual({ token: "graphql_unauthorized" });
    fake.answer({ status: 503, body: "down" }, 1);
    expect(await fieldsOf(addProjectToken(admin, { token: fake.projectToken("proj-a") }))).toEqual({ token: "http_503" });
    fake.answer((request) => (request.operation === "usage" ? { status: 429, body: {} } : undefined));
    expect(await fieldsOf(addProjectToken(admin, { token: fake.projectToken("proj-a") }))).toEqual({ token: "rate_limited" });
    expect(await fieldsOf(addProjectToken(admin, { token: " " }))).toEqual({ token: "required" });

    expect(await projectTokens(admin)).toEqual([]);
    expect(await projects(admin)).toEqual([]);
    expect(await connection(admin)).toMatchObject({ connected: false });
    expect(await getDb().execute(sql`select 1 from plt_audit_log`)).toHaveLength(0);
    expect(sendJob).not.toHaveBeenCalled();
  });

  it("keeps the two modes apart: no project token beside a workspace, and no workspace beside project tokens", async () => {
    await connect();
    expect(await fieldsOf(addProjectToken(admin, { token: fake.projectToken("proj-a") }))).toEqual({ token: "workspace_connected" });
    expect(await projectTokens(admin)).toEqual([]);

    await disconnectRailway(admin);
    await addToken("proj-a");
    expect(await fieldsOf(connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE }))).toEqual({ token: "project_tokens_exist" });
    expect(await connection(admin)).toMatchObject({ connected: true, workspaceId: null });
    await expect(refreshProjects(admin)).rejects.toMatchObject({ code: "not_connected" });
    vi.mocked(sendJob).mockClear();
    await syncNow(admin);
    expect(sendJob).toHaveBeenCalledWith("infra.sync");

    // The workspace's projects with no token and no link leave the cache; a linked one stays, as after a disconnect.
    expect((await projects(admin)).map((project) => project.projectId)).toEqual(["proj-a"]);

    await removeProjectToken(admin, { projectId: "proj-a" });
    await connect();
    expect(await connection(admin)).toMatchObject({ connected: true, workspaceId: WORKSPACE });
  });

  it("lets one of a project token and a workspace token win when both are added at once", async () => {
    fake.projects.push(...SHOPS);
    const [token, workspace] = await Promise.allSettled([
      addProjectToken(admin, { token: fake.projectToken("proj-a") }),
      connectRailway(admin, { token: fake.token, workspaceId: WORKSPACE }),
    ]);

    expect([token.status, workspace.status].toSorted()).toEqual(["fulfilled", "rejected"]);
    const refused = (token.status === "rejected" ? token.reason : workspace.status === "rejected" ? workspace.reason : undefined) as InvalidInputError;
    expect(refused.fields).toEqual(token.status === "rejected" ? { token: "workspace_connected" } : { token: "project_tokens_exist" });
    const [modes] = await getDb().execute<{ tokens: number; connections: number }>(
      sql`select (select count(*)::int from inf_project_tokens) as tokens, (select count(*)::int from inf_connection) as connections`,
    );
    expect(modes?.tokens === 1 ? modes.connections : modes?.tokens).toBe(0);
  });

  it("replaces a project's token keeping where its sync stands, and refuses a token of another project", async () => {
    const first = await addToken("proj-a");
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 1]);
    await resumeTokensAt("2026-12-09");
    await pass();
    await getDb().execute(sql`update inf_project_tokens set status = 'failed', last_error_code = 'http_500'`);

    const second = fake.projectToken("proj-a", "env-production");
    await replaceProjectToken(admin, { projectId: "proj-a", token: second });
    expect(await projectTokens(admin)).toMatchObject([{ projectId: "proj-a", environmentId: "env-production", through: TODAY, status: "ready", errorCode: null }]);

    // Adding a token of a project that has one is the same replacement.
    const third = fake.projectToken("proj-a", "env-production");
    await addProjectToken(admin, { token: third });
    expect(await projectTokens(admin)).toMatchObject([{ through: TODAY }]);
    expect(await auditOf({ type: "railway_project_token", id: "proj-a" })).toEqual([
      ["infra.add_project_token", ["token"]],
      ["infra.replace_project_token", ["token", "environmentId"]],
      ["infra.replace_project_token", ["token"]],
    ]);

    fake.requests.length = 0;
    await pass();
    expect(fake.requests.map((request) => request.projectToken)).toEqual([third, third]);
    expect(fake.requests).not.toContainEqual(expect.objectContaining({ projectToken: first }));

    expect(await fieldsOf(replaceProjectToken(admin, { projectId: "proj-a", token: fake.projectToken("proj-b") }))).toEqual({ token: "other_project" });
    await expect(replaceProjectToken(admin, { projectId: "proj-b", token: fake.projectToken("proj-b") })).rejects.toBeInstanceOf(NotFoundError);
    expect((await projectTokens(admin)).map((token) => token.projectId)).toEqual(["proj-a"]);
  });

  it("orders two changes to one client's links: the second does not bring back what the first took away and is gone", async () => {
    await addToken("proj-a");
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    const [gone, kept] = [{ projectId: "proj-a", serviceId: "svc-a-web" }, { projectId: "proj-a", serviceId: "svc-a-db" }];
    await linkClient(admin, { clientId: client, links: [gone] });
    await getDb().execute(sql`update inf_projects set services = '[{"id":"svc-a-db","name":"db","deleted":false}]'::jsonb where project_id = 'proj-a'`);

    // With the project held, both are under way before either can write.
    const both = await getDb().transaction(async (tx) => {
      await tx.execute(sql`select 1 from inf_projects where project_id = 'proj-a' for update`);
      const first = linkClient(admin, { clientId: client, links: [kept] });
      await waiting(1);
      const second = linkClient(admin, { clientId: client, links: [gone, kept] });
      const settled = Promise.allSettled([first, second]);
      await waiting(2);
      return { settled };
    });
    const [first, second] = await both.settled;

    expect(first).toMatchObject({ status: "fulfilled" });
    expect(second).toMatchObject({ status: "rejected", reason: { fields: { "links.0.serviceId": "unknown_service" } } });
    expect((await sources(admin))[0]?.links).toEqual([kept]);
  });

  it("refuses to remove a token while a client is linked to its project, and then removes it with the cached project", async () => {
    await addToken("proj-a");
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a", serviceId: "svc-a-db" }] });
    use(TODAY, ["proj-a", "svc-a-db", "CPU_USAGE", 2]);
    await resumeTokensAt(TODAY);
    await pass();

    expect(await fieldsOf(removeProjectToken(admin, { projectId: "proj-a" }))).toEqual({ projectId: "project_linked" });
    expect(await projectTokens(admin)).toHaveLength(1);

    await linkClient(admin, { clientId: client, links: [] });
    await removeProjectToken(admin, { projectId: "proj-a" });
    await removeProjectToken(admin, { projectId: "proj-a" });
    expect(await projectTokens(admin)).toEqual([]);
    expect(await projects(admin)).toEqual([]);
    expect(await connection(admin)).toMatchObject({ connected: false });
    // The usage already read stays, as after a disconnect.
    expect(await usageRows(TODAY)).toEqual([["proj-a", "svc-a-db", "CPU_USAGE", "2.00000000"]]);
    expect((await auditOf({ type: "railway_project_token", id: "proj-a" })).map(([action]) => action)).toEqual(["infra.add_project_token", "infra.remove_project_token"]);
    expect(await fieldsOf(removeProjectToken(admin, { projectId: "../x" }))).toEqual({ projectId: "invalid" });
  });

  it("reads each project with its own token and rewrites only that project's rows of each day", async () => {
    const [tokenA, tokenB] = [await addToken("proj-a"), await addToken("proj-b")];
    fake.requests.length = 0;
    use("2026-11-01", ["proj-a", "svc-a-web", "CPU_USAGE", 1]);
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 10], ["proj-b", "svc-b-db", "DISK_USAGE_GB", 20]);
    // What another project left stored, from a workspace connected before: no token's pass is about it.
    await getDb().execute(sql`insert into inf_usage_daily (day, project_id, service_id, measurement, quantity) values (${TODAY}::date, 'proj-z', '', 'CPU_USAGE', 5)`);

    expect(await pass()).toEqual({ days: 80 });

    const asked = fake.requests.map((request) => [request.projectToken, request.variables.projectId]);
    expect(asked.filter(([token]) => token === tokenA).every(([, projectId]) => projectId === "proj-a")).toBe(true);
    expect(asked.filter(([token]) => token === tokenB).every(([, projectId]) => projectId === "proj-b")).toBe(true);
    expect(asked).toHaveLength(80);
    expect(await usageRows("2026-11-01")).toEqual([["proj-a", "svc-a-web", "CPU_USAGE", "1.00000000"]]);
    expect(await usageRows(TODAY)).toEqual([
      ["proj-a", "svc-a-web", "CPU_USAGE", "10.00000000"],
      ["proj-b", "svc-b-db", "DISK_USAGE_GB", "20.00000000"],
      ["proj-z", "", "CPU_USAGE", "5.00000000"],
    ]);
    expect(await projectTokens(admin)).toMatchObject([
      { projectId: "proj-a", through: TODAY, status: "ready" },
      { projectId: "proj-b", through: TODAY, status: "ready" },
    ]);
    expect((await connection(admin)).at).toBeInstanceOf(Date);
    expect(await connection(admin)).toMatchObject({ through: TODAY, status: "ready", errorCode: null });
    expect(await eventsOf()).toEqual([]);
  });

  it("writes nothing of another project that Railway returns to a token", async () => {
    await addToken("proj-a");
    await addToken("proj-b");
    await resumeTokensAt(TODAY);
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 1], ["proj-b", "svc-b-web", "CPU_USAGE", 2]);
    await pass();
    const before = (await projects(admin)).find((project) => project.projectId === "proj-b")?.services;

    // proj-a's token gets proj-b's rows too; proj-b's own read fails, so only proj-a's pass could write them.
    fake.answer((request) =>
      request.variables.projectId === "proj-a"
        ? { body: { data: { usage: [
            { measurement: "CPU_USAGE", value: 3, tags: { projectId: "proj-a", serviceId: "svc-a-web" } },
            { measurement: "CPU_USAGE", value: 999, tags: { projectId: "proj-b", serviceId: "svc-b-intruder" } },
          ] } } }
        : { status: 500, body: "" },
    );
    expect(await pass()).toEqual({ days: 2, failed: "http_500" });

    expect(await usageRows(TODAY)).toEqual([
      ["proj-a", "svc-a-web", "CPU_USAGE", "3.00000000"],
      ["proj-b", "svc-b-web", "CPU_USAGE", "2.00000000"],
    ]);
    expect((await projects(admin)).find((project) => project.projectId === "proj-b")?.services).toEqual(before);
  });

  it("goes on with the other tokens when one fails, and says so once for that token", async () => {
    await addToken("proj-a");
    await addToken("proj-b");
    await resumeTokensAt("2026-12-09");
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 1], ["proj-b", "svc-b-web", "CPU_USAGE", 2]);
    await pass();
    use(TODAY, ["proj-a", "svc-a-web", "CPU_USAGE", 7], ["proj-b", "svc-b-web", "CPU_USAGE", 9]);
    fake.answer((request) => (request.variables.projectId === "proj-a" ? { status: 500, body: "oops" } : undefined));

    // proj-a comes first, and fails at once.
    expect(await pass()).toEqual({ days: 2, failed: "http_500" });
    expect(await usageRows(TODAY)).toEqual([
      ["proj-a", "svc-a-web", "CPU_USAGE", "1.00000000"],
      ["proj-b", "svc-b-web", "CPU_USAGE", "9.00000000"],
    ]);
    expect(await projectTokens(admin)).toMatchObject([
      { projectId: "proj-a", status: "failed", errorCode: "http_500" },
      { projectId: "proj-b", status: "ready", errorCode: null },
    ]);
    expect(await connection(admin)).toMatchObject({ status: "failed", errorCode: "http_500" });
    expect(await eventsOf()).toEqual([{ level: "warn", code: "infra.sync_failed", subjectType: "railway_project_token", subjectId: "proj-a", data: { code: "http_500" } }]);

    await pass();
    expect(await eventsOf()).toHaveLength(1);

    // A token that no longer decrypts fails on its own, with its code.
    await getDb().execute(sql`update inf_project_tokens set token_enc = 'v1:garbage' where project_id = 'proj-b'`);
    fake.answer(() => undefined);
    expect(await pass()).toEqual({ days: 2, failed: "token_unreadable" });
    expect(await projectTokens(admin)).toMatchObject([
      { projectId: "proj-a", status: "ready" },
      { projectId: "proj-b", status: "failed", errorCode: "token_unreadable" },
    ]);
    expect((await eventsOf()).map((event) => [event.subjectId, event.data])).toEqual([
      ["proj-a", { code: "http_500" }],
      ["proj-b", { code: "token_unreadable" }],
    ]);
  });

  it("tells of an unknown measurement once across every token", async () => {
    await addToken("proj-a");
    await addToken("proj-b");
    await resumeTokensAt(TODAY);
    use(TODAY, ["proj-b", "svc-b-web", "NEW_MEASURE", 1]);
    await pass();
    // Now proj-a, read first, brings it too: proj-b told of it already.
    use(TODAY, ["proj-a", "svc-a-web", "NEW_MEASURE", 1], ["proj-b", "svc-b-web", "NEW_MEASURE", 1], ["proj-b", "svc-b-web", "OTHER_MEASURE", 1]);
    await pass();
    await pass();
    expect((await eventsOf()).map((event) => [event.subjectId, event.data])).toEqual([
      ["proj-b", { measurement: "NEW_MEASURE" }],
      ["proj-b", { measurement: "OTHER_MEASURE" }],
    ]);
  });

  it("prices a client linked to a token's project as before, covered from the token's first day", async () => {
    await addToken("proj-a");
    const client = await newClient();
    await setClientSource(admin, { clientId: client, kind: "railway" });
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }] });
    use("2026-11-03", ["proj-a", "svc-a-web", "CPU_USAGE", 1000], ["proj-a", "svc-a-web", "MEMORY_USAGE_GB", 2000], ["proj-a", "svc-a-db", "DISK_USAGE_GB", 1000], ["proj-a", "svc-a-db", "NETWORK_TX_GB", 10], ["proj-a", null, "NETWORK_TX_GB", 2]);
    expect(await syncedThrough()).toBeNull();

    await pass();

    const [entry] = await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [client] });
    // The same figure as with a workspace token: 1000 × 0.000462962963 + 2000 × 0.000231481481 + 1000 × 0.000003472222 + 12 × 0.05
    expect(entry?.source === "railway" ? entry.days.map((day) => [day.day, plain(day.usd)]) : null).toEqual([["2026-11-03", "1.529398147"]]);
    expect(entry).toMatchObject({ source: "railway", coveredFrom: "2026-11-01" });
    expect(await syncedThrough()).toBe(TODAY);

    // A token nobody is linked to does not hold billing back; a linked project without a token leaves its client uncovered.
    await addToken("proj-b");
    expect(await syncedThrough()).toBe(TODAY);
    await linkClient(admin, { clientId: client, links: [{ projectId: "proj-a" }, { projectId: "proj-b" }] });
    expect(await syncedThrough()).toBeNull();
    await getDb().execute(sql`delete from inf_project_tokens where project_id = 'proj-b'`);
    expect((await dailyCost({ from: "2026-11-01", to: "2026-11-30", clientIds: [client] }))[0]).toMatchObject({ coveredFrom: null });
  });

  it("never lets a project token out of its encrypted column, even when the server repeats it everywhere", async () => {
    fake.echoToken = true;
    fake.projects.push(...SHOPS);
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log"), vi.spyOn(console, "info")];
    for (const log of logs) log.mockImplementation(() => {});
    const token = fake.projectToken("proj-a");
    const leaks: string[] = [];
    const seen = (label: string, value: unknown) => {
      if (text(value).includes(token)) leaks.push(label);
    };
    try {
      fake.answer({ body: { errors: [{ message: `token ${token} is not allowed` }] } }, 1);
      seen("add error", await addProjectToken(admin, { token }).catch((error: unknown) => error));
      fake.projectReadable = false;
      await addProjectToken(admin, { token });
      await replaceProjectToken(admin, { projectId: "proj-a", token });
      await resumeTokensAt(TODAY);
      for (const answer of [{ status: 500, body: `internal error for ${token}` }, { body: { errors: [{ message: `bad ${token}` }] } }, { body: `<html>${token}</html>` }]) {
        fake.answer(answer);
        seen("sync result", await pass());
      }
      seen("projectTokens", await projectTokens(admin));
      seen("connection", await connection(admin));
      seen("projects", await projects(admin));
      seen("events", (await listEvents({ limit: 100 })).items);
      seen("audit", (await auditFor({ type: "railway_project_token", id: "proj-a" }, { limit: 100 })).items);
      seen("logs", logs.map((log) => log.mock.calls));
      for (const table of ["inf_projects", "inf_usage_daily", "plt_events", "plt_audit_log"]) seen(table, [...(await getDb().execute(sql.raw(`select to_jsonb(t) as row from ${table} t`)))]);
      const [stored] = await getDb().execute<{ token_enc: string; others: unknown }>(sql`select token_enc, to_jsonb(t) - 'token_enc' as others from inf_project_tokens t`);
      seen("inf_project_tokens but the token", stored?.others);
      expect(stored?.token_enc).not.toContain(token);
    } finally {
      for (const log of logs) log.mockRestore();
    }
    expect(leaks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------- the token never leaks

describe("infra: the token goes nowhere but its encrypted column", () => {
  it("is not in errors, events, audit, logs or reads, even when the server repeats it everywhere", async () => {
    fake.echoToken = true;
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log"), vi.spyOn(console, "info")];
    for (const log of logs) log.mockImplementation(() => {});
    const leaks: string[] = [];
    const wrongToken = "rw-this-token-is-wrong-0123456789";
    const seen = (label: string, value: unknown) => {
      if (text(value).includes(wrongToken) || text(value).includes(fake.token)) leaks.push(label);
    };

    try {
      // A denied token: the server's error repeats it.
      const denied = await connectRailway(admin, { token: wrongToken, workspaceId: WORKSPACE }).catch((error: unknown) => error);
      seen("connect error", denied);
      expect(denied).toBeInstanceOf(InvalidInputError);

      await connect();
      await resumeAt(TODAY);
      for (const answer of [
        { status: 500, body: `internal error for ${fake.token}` },
        { body: { errors: [{ message: `token ${fake.token} is not allowed` }] } },
        { status: 400, body: { errors: [{ message: `bad ${fake.token}` }] } },
        { body: { data: { usage: [{ measurement: fake.token, value: 1, tags: { projectId: fake.token } }] } } },
        { body: `<html>${fake.token}</html>` },
      ]) {
        fake.answer(answer);
        const result = await pass();
        seen("sync result", result);
      }
      fake.answer({ status: 429, headers: { "retry-after": "99" }, body: fake.token });
      seen("rate limited", await pass());
      fake.reset();
      fake.echoToken = true;
      fake.projects.push(...SHOPS);
      await pass();
      await refreshProjects(admin);
      fake.answer({ status: 500, body: fake.token });
      seen("refresh error", await refreshProjects(admin).catch((error: unknown) => error));

      seen("connection", await connection(admin));
      seen("lastSync", await lastSync(admin));
      seen("projects", await projects(admin));
      seen("sources", await sources(admin));
      seen("events", (await listEvents({ limit: 100 })).items);
      seen("audit", (await auditFor({ type: "railway_connection", id: "1" }, { limit: 100 })).items);
      seen("logs", logs.map((log) => log.mock.calls));
      for (const table of ["inf_projects", "inf_client_sources", "inf_client_links", "inf_usage_daily", "inf_prices", "plt_events", "plt_audit_log"]) {
        const rows = await getDb().execute(sql.raw(`select to_jsonb(t) as row from ${table} t`));
        seen(table, [...rows]);
      }
      const [stored] = await getDb().execute<{ token_enc: string; others: unknown }>(sql`select token_enc, to_jsonb(c) - 'token_enc' as others from inf_connection c`);
      seen("inf_connection but the token", stored?.others);
      expect(stored?.token_enc).not.toContain(fake.token);
    } finally {
      for (const log of logs) log.mockRestore();
    }
    expect(leaks).toEqual([]);
  });
});
