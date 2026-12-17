import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

import type * as access from "@/cores/access";
import type { ScopeResult } from "@/cores/access";
import { getAgentSettings, listAgentVersions, updateAgentConfig } from "@/cores/bots";
import { closeDb, getDb, runMigrations } from "@/platform/db";
import { dictionary } from "@/platform/i18n";

import { admin, seedBot, signedIn } from "../../../contacts/_test-kit";
import BotVersionPage, { generateMetadata as detailMetadata } from "./[versionId]/page";
import { restoreVersionAction } from "./actions";
import BotVersionsPage, { generateMetadata as listMetadata } from "./page";
import BotPage from "../page";

let current: ScopeResult;

// The pages and the action run with the real guards and cores: only who is asking, the locale and the shell around them are replaced.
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
vi.mock("@/app/_chrome/chrome", () => ({ getLocale: async () => "en", getBrand: async () => ({ name: "BubbleChat", accent: null }) }));
vi.mock("../../../_shell/PanelShell", () => ({ PanelShell: ({ children }: { children: unknown }) => children }));

beforeAll(() => runMigrations(inject("testDatabaseUrl")));
afterAll(() => closeDb());
beforeEach(() => {
  current = signedIn(admin);
});

const listPage = async (botId: string, cursor?: string) =>
  renderToStaticMarkup(
    await BotVersionsPage({
      params: Promise.resolve({ id: botId }),
      searchParams: Promise.resolve(cursor === undefined ? {} : { cursor }),
    }),
  );
const detailPage = async (botId: string, versionId: string) =>
  renderToStaticMarkup(await BotVersionPage({ params: Promise.resolve({ id: botId, versionId }) }));
const versionsOf = async (botId: string) => (await listAgentVersions(admin, { botId, limit: 100 })).items;

describe("version history pages and action", () => {
  it("lists the admin's bot versions with links, origin, author fallback and a link back to the Agente tab", async () => {
    const { botId } = await seedBot();
    await updateAgentConfig(admin, botId, { systemPrompt: "Changed prompt", maxSteps: 7 });
    const versions = await versionsOf(botId);
    const html = await listPage(botId);
    const t = dictionary("en").bots.versions;
    expect(html).toContain(t.title);
    expect(html).toContain(t.origins.created);
    expect(html).toContain(t.origins.updated);
    expect(html).toContain(t.list.matchesCurrent);
    expect(html).toContain(`href="/bots/${botId}/versions/${versions[0]?.id}"`);
    expect(html).toContain(t.list.view);
    expect(html).toContain(`href="/bots/${botId}?tab=agent"`);
    expect(html).toContain(dictionary("en").bots.fields.prompt.label);
    expect(html).toContain(t.deletedActor);
    expect((await listMetadata()).title).toBe(t.title);
    // A manipulated or expired cursor starts again from the first page instead of breaking the screen.
    const fallback = await listPage(botId, "not-a-cursor");
    expect(fallback).toContain(t.title);
    expect(fallback).toContain(`href="/bots/${botId}/versions/${versions[0]?.id}"`);
    const tooLong = await listPage(botId, "x".repeat(513));
    expect(tooLong).toContain(t.title);
    expect(tooLong).toContain(`href="/bots/${botId}/versions/${versions[0]?.id}"`);
  });

  it("shows one version compared with the current configuration, with a textual prompt diff and the restore confirmation", async () => {
    const { botId } = await seedBot();
    const initial = (await versionsOf(botId))[0];
    await updateAgentConfig(admin, botId, { systemPrompt: "Changed prompt", maxSteps: 7, provider: "openai", providerOnly: true });
    const html = await detailPage(botId, initial?.id ?? "");
    const d = dictionary("en").bots.versions.detail;
    expect(html).toContain(d.compareTitle);
    expect(html).toContain(d.promptChanged);
    expect(html).toContain(d.diffRemoved);
    expect(html).toContain(d.diffAdded);
    expect(html).toContain("Changed prompt");
    expect(html).toContain(d.fullPrompt);
    expect(html).toContain(d.restore);
    expect(html).toContain(d.configTitle);
    expect(html).toContain(d.current);
    expect(html).toContain(d.version);
    expect(html).toContain(`openai · ${dictionary("en").bots.agent.provider.mode.only}`);
    expect((await detailMetadata()).title).toBe(d.metaTitle);
  });

  it("shows the current version as matching with no restore button, and 404s unknown bots or versions", async () => {
    const { botId } = await seedBot();
    const latest = (await versionsOf(botId))[0];
    const html = await detailPage(botId, latest?.id ?? "");
    const d = dictionary("en").bots.versions.detail;
    expect(html).toContain(d.matchesCurrent);
    expect(html).toContain(d.matchesCurrentNote);
    expect(html).not.toContain(d.restoreTitle);
    await expect(detailPage(botId, "999999999999")).rejects.toThrow("not-found");
    await expect(detailPage(botId, "not-a-number")).rejects.toThrow("not-found");
    await expect(listPage("not-a-uuid")).rejects.toThrow("not-found");
  });

  it("is the admin's alone: a client gets a 404 in list, detail and metadata, and the bot page has no history link for it", async () => {
    const { botId, client } = await seedBot();
    const version = (await versionsOf(botId))[0];
    const adminHtml = renderToStaticMarkup(
      await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "agent" }) }),
    );
    expect(adminHtml).toContain(`href="/bots/${botId}/versions"`);
    expect(adminHtml).toContain(dictionary("en").bots.agent.versionsLink);

    current = signedIn(client);
    await expect(listPage(botId)).rejects.toThrow("not-found");
    await expect(detailPage(botId, version?.id ?? "")).rejects.toThrow("not-found");
    await expect(listMetadata()).rejects.toThrow("not-found");
    await expect(detailMetadata()).rejects.toThrow("not-found");
    const clientHtml = renderToStaticMarkup(
      await BotPage({ params: Promise.resolve({ id: botId }), searchParams: Promise.resolve({ tab: "agent" }) }),
    );
    expect(clientHtml).not.toContain(`/bots/${botId}/versions`);
    expect(clientHtml).not.toContain(dictionary("en").bots.agent.versionsLink);
  });

  it("restores the version with only the ids bound by the page, refreshes and reports success or a translated error", async () => {
    const { botId, client } = await seedBot();
    const initial = (await versionsOf(botId))[0];
    const original = await getAgentSettings(admin, botId);
    await updateAgentConfig(admin, botId, { systemPrompt: "Changed prompt", maxSteps: 7 });
    const extra = new FormData();
    extra.set("systemPrompt", "Hacked prompt");
    expect(await restoreVersionAction(botId, initial?.id ?? "", {}, extra)).toEqual({
      notice: { tone: "success", text: dictionary("en").bots.versions.detail.restoreSaved },
    });
    expect(await getAgentSettings(admin, botId)).toEqual(original);
    expect(await versionsOf(botId)).toHaveLength(3);
    // Restoring again when the configuration already matches does not announce a restore.
    expect(await restoreVersionAction(botId, initial?.id ?? "", {}, new FormData())).toEqual({
      notice: { tone: "success", text: dictionary("en").bots.versions.detail.restoreUnchanged },
    });
    expect(await versionsOf(botId)).toHaveLength(3);
    const failure = await restoreVersionAction(botId, "999999999999", {}, new FormData());
    expect(failure.notice?.tone).toBe("danger");
    expect(failure.notice?.text).toBeTruthy();
    const inserted = await getDb().execute(sql`
      insert into bot_agent_versions (bot_id, actor_type, actor_id, origin, changed_fields, schema_version, settings)
      values (${botId}::uuid, 'admin', ${admin.userId}, 'updated', '{}'::text[], 1, ${JSON.stringify({ ...(original as object), extra: true })}::jsonb)
      returning id`);
    const invalidId = String((Array.isArray(inserted) ? inserted[0] : inserted)?.id);
    const invalidNotice = await restoreVersionAction(botId, invalidId, {}, new FormData());
    expect(invalidNotice.notice?.tone).toBe("danger");
    expect(invalidNotice.notice?.text).toBeTruthy();

    current = signedIn(client);
    await expect(restoreVersionAction(botId, initial?.id ?? "", {}, new FormData())).rejects.toThrow("not-found");
    current = signedIn(admin);
    // The three real versions plus the invalid row inserted above; the refused client call added nothing.
    expect(await versionsOf(botId)).toHaveLength(4);
  });
});
