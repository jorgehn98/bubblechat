import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";

import { createClient } from "@/cores/clients";
import { auditFor } from "@/platform/audit";
import { closeDb, getDb, InvalidCursorError, runMigrations } from "@/platform/db";
import { encodeCursor } from "@/platform/db/cursor";
import { ForbiddenError, InvalidInputError, NotFoundError, type Scope } from "@/platform/domain";

import {
  createBot,
  getAgentSettings,
  getAgentVersion,
  listAgentVersions,
  restoreAgentVersion,
  setAdminStatus,
  setBotLanguages,
  updateAgentConfig,
  type AgentSettings,
  type AgentVersionSummary,
} from ".";
import { AGENT_CONFIG_FIELDS } from "./internal/rules";
import { botAgentVersions, botBots } from "./schema";

const admin: Scope = { kind: "admin", userId: randomUUID() };
const asClient = (clientId: string): Scope => ({ kind: "client", userId: randomUUID(), clientId });

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());

const tag = () => randomUUID().slice(0, 8);
const newClient = async () => (await createClient(admin, { name: `Client ${tag()}` })).id;
const baseAgent = {
  systemPrompt: "You help visitors of {{brand_name}}.",
  model: "openai/gpt-5.5",
  fallbackModels: ["x-ai/grok-4.7"],
  zdr: false,
};
const newBot = async (clientId: string, extra: Partial<typeof baseAgent> = {}) =>
  (await createBot(admin, { clientId, name: `Bot ${tag()}`, ...baseAgent, ...extra })).id;

async function allVersions(botId: string): Promise<AgentVersionSummary[]> {
  const found: AgentVersionSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await listAgentVersions(admin, { botId, cursor, limit: 100 });
    found.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return found;
}

const auditEntries = async (botId: string) => (await auditFor({ type: "bot", id: botId }, { limit: 100 })).items.toReversed();

describe("bots: agent configuration versions", () => {
  it("records a complete created version in the same transaction as the bot, with real defaults and no prompt in the list", async () => {
    const clientId = await newClient();
    const id = await newBot(clientId);
    const page = await listAgentVersions(admin, { botId: id, limit: 10 });
    expect(page.total).toBe(1);
    const [summary] = page.items;
    expect(summary).toMatchObject({
      actor: { type: "admin", id: admin.userId },
      origin: "created",
      restoredFrom: null,
      changedFields: [...AGENT_CONFIG_FIELDS],
      matchesCurrent: true,
    });
    expect(summary?.id).toMatch(/^[1-9]\d*$/);
    expect("settings" in (summary ?? {})).toBe(false);
    expect(JSON.stringify(page)).not.toContain("You help visitors");
    const detail = await getAgentVersion(admin, id, summary?.id ?? "");
    expect(detail?.settings).toEqual(await getAgentSettings(admin, id));
    expect(detail?.settings).toMatchObject({
      systemPrompt: baseAgent.systemPrompt,
      model: baseAgent.model,
      fallbackModels: baseAgent.fallbackModels,
      zdr: false,
      reasoningEffort: null,
      maxOutputTokens: null,
      turnTimeoutSeconds: null,
      toolTimeoutSeconds: null,
      maxSteps: null,
      maxToolCalls: null,
      historyMessages: null,
      mcpConcurrentCalls: null,
      provider: null,
      providerOnly: false,
      imageHosts: [],
    });
    expect("name" in (detail?.settings ?? {})).toBe(false);
  });

  it("records only real updates, with the same changed fields as the audit and without values", async () => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, { systemPrompt: "New prompt", maxSteps: 7, provider: "OpenAI", imageHosts: ["img.example.com", "img.example.com"] });
    const versions = await allVersions(id);
    expect(versions).toHaveLength(2);
    const [latest] = versions;
    expect(latest).toMatchObject({
      origin: "updated",
      changedFields: ["systemPrompt", "maxSteps", "provider", "imageHosts"],
      matchesCurrent: true,
    });
    const detail = await getAgentVersion(admin, id, latest?.id ?? "");
    expect(detail?.settings).toMatchObject({ systemPrompt: "New prompt", maxSteps: 7, provider: "openai", imageHosts: ["img.example.com"] });
    const audit = await auditEntries(id);
    const update = audit.find((entry) => entry.change.action === "bot.update_agent");
    expect(update?.change.fields).toEqual(["systemPrompt", "maxSteps", "provider", "imageHosts"]);
    expect(JSON.stringify(audit)).not.toContain("New prompt");

    // Whitespace, uppercase provider and repeated hosts normalize to the same values: no new version and no audit.
    await updateAgentConfig(admin, id, { systemPrompt: "  New prompt  ", model: baseAgent.model, fallbackModels: baseAgent.fallbackModels, zdr: false, provider: "openai", imageHosts: ["img.example.com"] });
    expect(await allVersions(id)).toHaveLength(2);
    expect((await auditEntries(id)).filter((entry) => entry.change.action === "bot.update_agent")).toHaveLength(1);

    // Status and visitor languages are not part of AgentSettings and must not create versions.
    await setAdminStatus(admin, id, "paused");
    await setAdminStatus(admin, id, "active");
    await setBotLanguages(admin, id, { languages: ["en"], defaultLanguage: "en" });
    expect(await allVersions(id)).toHaveLength(2);
  });

  it("stores and reads a 200000-character prompt without returning it in the version list", async () => {
    const id = await newBot(await newClient(), { systemPrompt: "Short prompt." });
    const longPrompt = "x".repeat(200_000);
    await updateAgentConfig(admin, id, { systemPrompt: longPrompt });
    const page = await listAgentVersions(admin, { botId: id, limit: 10 });
    expect(JSON.stringify(page)).not.toContain(longPrompt);
    const updated = page.items.find((item) => item.origin === "updated");
    const detail = await getAgentVersion(admin, id, updated?.id ?? "");
    expect(detail?.settings.systemPrompt).toBe(longPrompt);
    expect(detail?.settings.systemPrompt).toHaveLength(200_000);
  });

  it("paginates newest first with a bot-bound numeric cursor and rejects malformed cursors and ids", async () => {
    const id = await newBot(await newClient());
    await updateAgentConfig(admin, id, { maxSteps: 2 });
    await updateAgentConfig(admin, id, { maxSteps: 3 });
    await updateAgentConfig(admin, id, { maxSteps: 4 });
    const first = await listAgentVersions(admin, { botId: id, limit: 2 });
    expect(first.total).toBe(4);
    expect(first.items.map((item) => item.origin)).toEqual(["updated", "updated"]);
    expect(first.nextCursor).not.toBeNull();
    const second = await listAgentVersions(admin, { botId: id, cursor: first.nextCursor ?? undefined, limit: 2 });
    expect(second.total).toBe(4);
    expect(second.items.map((item) => item.origin)).toEqual(["updated", "created"]);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(4);

    const other = await newBot(await newClient());
    await expect(listAgentVersions(admin, { botId: other, cursor: first.nextCursor ?? undefined, limit: 2 })).rejects.toThrow(InvalidCursorError);
    const nonNumeric = encodeCursor({ at: "2026-01-01T00:00:00.000000Z", id: "abc" }, id);
    await expect(listAgentVersions(admin, { botId: id, cursor: nonNumeric, limit: 2 })).rejects.toThrow(InvalidCursorError);
    await expect(listAgentVersions(admin, { botId: id, cursor: "not-a-cursor", limit: 2 })).rejects.toThrow(InvalidCursorError);
    await expect(listAgentVersions(admin, { botId: "nope", limit: 2 })).resolves.toEqual({ items: [], nextCursor: null, total: 0 });
    await expect(listAgentVersions(admin, { botId: randomUUID(), limit: 2 })).resolves.toEqual({ items: [], nextCursor: null, total: 0 });
  });

  it("marks every version whose snapshot matches the current configuration, even repeated content", async () => {
    const id = await newBot(await newClient());
    const firstId = (await allVersions(id))[0]?.id ?? "";
    await updateAgentConfig(admin, id, { systemPrompt: "Version B" });
    await updateAgentConfig(admin, id, { systemPrompt: "Version C" });
    await restoreAgentVersion(admin, id, firstId);
    const versions = await allVersions(id);
    expect(versions.map((item) => item.origin)).toEqual(["restored", "updated", "updated", "created"]);
    expect(versions.filter((item) => item.matchesCurrent).map((item) => item.id)).toEqual([versions[0]?.id, firstId]);
    expect((await getAgentVersion(admin, id, firstId))?.matchesCurrent).toBe(true);
    expect((await getAgentVersion(admin, id, versions[1]?.id ?? ""))?.matchesCurrent).toBe(false);

    // Restoring the current content again is a no-op: no new row and no audit entry.
    await restoreAgentVersion(admin, id, firstId);
    expect(await allVersions(id)).toHaveLength(4);
  });

  it("restores atomically and append-only, audits only field names, allows restoring back and no-ops on current", async () => {
    const id = await newBot(await newClient());
    const v1 = (await allVersions(id))[0];
    const original = await getAgentSettings(admin, id);
    await updateAgentConfig(admin, id, { systemPrompt: "Version B", maxSteps: 4 });
    const v2 = (await allVersions(id))[0];
    const beforeAudit = await auditEntries(id);

    await restoreAgentVersion(admin, id, v1?.id ?? "");
    const afterRestore = await allVersions(id);
    expect(afterRestore).toHaveLength(3);
    expect(afterRestore[0]).toMatchObject({
      origin: "restored",
      restoredFrom: v1?.id,
      changedFields: ["systemPrompt", "maxSteps"],
      matchesCurrent: true,
    });
    expect(await getAgentSettings(admin, id)).toEqual(original);
    const auditAfter = await auditEntries(id);
    expect(auditAfter.slice(beforeAudit.length).map((entry) => entry.change.action)).toEqual(["bot.restore_agent"]);
    expect(auditAfter.at(-1)?.change.fields).toEqual(["systemPrompt", "maxSteps"]);
    expect(JSON.stringify(auditAfter)).not.toContain("Version B");

    // Restoring the newer version is reversible and appends another restored row.
    await restoreAgentVersion(admin, id, v2?.id ?? "");
    expect(await getAgentSettings(admin, id)).toMatchObject({ systemPrompt: "Version B", maxSteps: 4 });
    const back = await allVersions(id);
    expect(back).toHaveLength(4);
    expect(back[0]).toMatchObject({ origin: "restored", restoredFrom: v2?.id, changedFields: ["systemPrompt", "maxSteps"] });

    // Restoring what is already current writes nothing, audits nothing and appends nothing.
    const auditBeforeNoop = await auditEntries(id);
    await restoreAgentVersion(admin, id, v2?.id ?? "");
    expect(await allVersions(id)).toHaveLength(4);
    expect(await auditEntries(id)).toHaveLength(auditBeforeNoop.length);
  });

  it("returns null for invalid stored snapshots and refuses to restore them without changing anything", async () => {
    const id = await newBot(await newClient());
    const valid = (await getAgentSettings(admin, id)) as AgentSettings;
    const insertRaw = async (schemaVersion: number, settings: unknown) => {
      const [row] = await getDb()
        .insert(botAgentVersions)
        .values({
          botId: id,
          actorType: "admin",
          actorId: admin.userId,
          origin: "updated",
          changedFields: [],
          schemaVersion,
          settings: settings as AgentSettings,
        })
        .returning({ id: botAgentVersions.id });
      return String(row?.id);
    };
    const corrupt = await insertRaw(1, { ...valid, extra: true });
    const unknownVersion = await insertRaw(99, valid);
    const badCrossRule = await insertRaw(1, { ...valid, provider: null, providerOnly: true });
    const before = await allVersions(id);
    const auditBefore = (await auditEntries(id)).length;
    for (const versionId of [corrupt, unknownVersion, badCrossRule]) {
      expect(await getAgentVersion(admin, id, versionId)).toBeNull();
      await expect(restoreAgentVersion(admin, id, versionId)).rejects.toThrow(InvalidInputError);
    }
    expect(await allVersions(id)).toHaveLength(before.length);
    expect(await getAgentSettings(admin, id)).toEqual(valid);
    expect(await auditEntries(id)).toHaveLength(auditBefore);
  });

  it("answers malformed, unknown and foreign ids like missing ones, and forbids client scopes in every channel", async () => {
    const clientA = await newClient();
    const clientB = await newClient();
    const botA = await newBot(clientA);
    const botB = await newBot(clientB);
    const versionA = (await allVersions(botA))[0]?.id ?? "";
    expect(await getAgentVersion(admin, botB, versionA)).toBeNull();
    expect(await getAgentVersion(admin, "not-a-uuid", versionA)).toBeNull();
    expect(await getAgentVersion(admin, botA, "0")).toBeNull();
    expect(await getAgentVersion(admin, botA, "abc")).toBeNull();
    expect(await getAgentVersion(admin, botA, "1.5")).toBeNull();
    await expect(restoreAgentVersion(admin, botB, versionA)).rejects.toThrow(NotFoundError);
    await expect(restoreAgentVersion(admin, botA, "abc")).rejects.toThrow(NotFoundError);
    await expect(restoreAgentVersion(admin, "not-a-uuid", versionA)).rejects.toThrow(NotFoundError);


    const clientScope = asClient(clientA);
    await expect(listAgentVersions(clientScope, { botId: botA, limit: 10 })).rejects.toThrow(ForbiddenError);
    await expect(listAgentVersions(clientScope, { botId: "malformed", limit: 10 })).rejects.toThrow(ForbiddenError);
    await expect(getAgentVersion(clientScope, botA, versionA)).rejects.toThrow(ForbiddenError);
    await expect(getAgentVersion(clientScope, "malformed", "abc")).rejects.toThrow(ForbiddenError);
    await expect(restoreAgentVersion(clientScope, botA, versionA)).rejects.toThrow(ForbiddenError);
    await expect(restoreAgentVersion(clientScope, "malformed", "abc")).rejects.toThrow(ForbiddenError);
  });

  it("serializes concurrent updates and a concurrent restore without losing changes or leaving the latest version stale", async () => {
    const id = await newBot(await newClient());
    await Promise.all([updateAgentConfig(admin, id, { maxSteps: 5 }), updateAgentConfig(admin, id, { maxToolCalls: 7 })]);
    expect(await getAgentSettings(admin, id)).toMatchObject({ maxSteps: 5, maxToolCalls: 7 });
    const concurrent = await allVersions(id);
    expect(concurrent).toHaveLength(3);
    expect(concurrent[0]?.matchesCurrent).toBe(true);
    expect(concurrent[0]?.changedFields).toHaveLength(1);
    expect([concurrent[0]?.changedFields[0], concurrent[1]?.changedFields[0]].toSorted()).toEqual(["maxSteps", "maxToolCalls"]);

    const v1 = concurrent.at(-1)?.id ?? "";
    await Promise.all([updateAgentConfig(admin, id, { maxSteps: 9 }), restoreAgentVersion(admin, id, v1)]);
    const after = await allVersions(id);
    expect(after).toHaveLength(5);
    expect(after[0]?.matchesCurrent).toBe(true);
    const latest = await getAgentVersion(admin, id, after[0]?.id ?? "");
    expect(latest?.settings).toEqual(await getAgentSettings(admin, id));
  });

  it("cascades version deletion with the bot, including restored_from references", async () => {
    const id = await newBot(await newClient());
    const v1 = (await allVersions(id))[0]?.id ?? "";
    await updateAgentConfig(admin, id, { systemPrompt: "Changed" });
    await restoreAgentVersion(admin, id, v1);
    await getDb().delete(botBots).where(eq(botBots.id, id));
    const left = await getDb().select({ id: botAgentVersions.id }).from(botAgentVersions).where(eq(botAgentVersions.botId, id));
    expect(left).toEqual([]);
  });
});

describe("bots: bots_agent_versions migration backfill", () => {
  it("seeds one complete initial snapshot per existing bot without changing bot_bots", async () => {
    const runUrl = inject("testDatabaseUrl");
    const adminDb = postgres(runUrl, { max: 1, onnotice: () => {} });
    const baseName = new URL(runUrl).pathname.slice(1);
    const scratchName = `${baseName.slice(0, 45)}_v${randomUUID().slice(0, 6)}`;
    const scratchUrl = Object.assign(new URL(runUrl), { pathname: `/${scratchName}` }).toString();
    const folder = mkdtempSync(path.join(tmpdir(), "bc-versions-mig-"));
    let scratch: postgres.Sql | null = null;
    try {
      await adminDb.unsafe(`create database "${scratchName}"`);
      const journalPath = path.join(process.cwd(), "drizzle/meta/_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
      const previous = journal.entries.slice(0, -1);
      mkdirSync(path.join(folder, "meta"), { recursive: true });
      writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: previous }, null, 2));
      for (const entry of previous) cpSync(path.join(process.cwd(), "drizzle", `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
      await runMigrations(scratchUrl, { migrationsFolder: folder });

      scratch = postgres(scratchUrl, { max: 1, onnotice: () => {} });
      const [client] = await scratch<{ id: string }[]>`insert into cli_clients (name) values (${`Backfill ${tag()}`}) returning id`;
      const [bot] = await scratch<{ id: string }[]>`
        insert into bot_bots (client_id, name, system_prompt, model, fallback_models, zdr, max_steps, provider, provider_only, image_hosts)
        values (${client?.id as string}, 'Backfill bot', 'Prompt', 'openai/gpt-5.5', array['x-ai/grok-4.7'], true, 7, 'openai', true, array['img.example.com'])
        returning id`;
      const botId = bot?.id as string;

      await runMigrations(scratchUrl, { migrationsFolder: path.join(process.cwd(), "drizzle") });
      const rows = await scratch<
        {
          bot_id: string;
          actor_type: string;
          actor_id: string;
          origin: string;
          changed_fields: string[];
          schema_version: number;
          settings: Record<string, unknown>;
        }[]
      >`select bot_id, actor_type, actor_id, origin, changed_fields, schema_version, settings from bot_agent_versions`;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        bot_id: botId,
        actor_type: "system",
        actor_id: "migration",
        origin: "initial",
        schema_version: 1,
      });
      expect(rows[0]?.changed_fields).toEqual([...AGENT_CONFIG_FIELDS]);
      expect(rows[0]?.settings).toEqual({
        systemPrompt: "Prompt",
        model: "openai/gpt-5.5",
        fallbackModels: ["x-ai/grok-4.7"],
        zdr: true,
        reasoningEffort: null,
        maxOutputTokens: null,
        turnTimeoutSeconds: null,
        toolTimeoutSeconds: null,
        maxSteps: 7,
        maxToolCalls: null,
        historyMessages: null,
        mcpConcurrentCalls: null,
        provider: "openai",
        providerOnly: true,
        imageHosts: ["img.example.com"],
      });
      const [unchanged] = await scratch<{ system_prompt: string; max_steps: number | null }[]>`select system_prompt, max_steps from bot_bots where id = ${botId}`;
      expect(unchanged).toEqual({ system_prompt: "Prompt", max_steps: 7 });
    } finally {
      if (scratch) await scratch.end({ timeout: 5 });
      rmSync(folder, { recursive: true, force: true });
      await adminDb.unsafe(`drop database if exists "${scratchName}" with (force)`).catch(() => {});
      await adminDb.end({ timeout: 5 });
    }
  });
});
