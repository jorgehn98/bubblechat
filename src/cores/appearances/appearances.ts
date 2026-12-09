import { isDeepStrictEqual } from "node:util";

import { and, count, desc, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { ownerOf } from "@/cores/bots";
import { clientStatus } from "@/cores/clients";
import { record } from "@/platform/audit";
import { getEnv } from "@/platform/config/env";
import { getDb, type Executor } from "@/platform/db";
import { afterCursor, cursorAt, pageLimitSchema, toPage, type Page } from "@/platform/db/cursor";
import { actorOf, assertAdmin, ConflictError, ForbiddenError, InvalidInputError, isUuid, NotFoundError, parseInput, type Scope } from "@/platform/domain";
import { validateImage, type ImageType } from "@/platform/validation";

import { originMatches } from "./internal/domains";
import { fitLanguage, isLanguage, toPublicConfig, type AppearancePublicConfig, type ImageKind, type PoweredByMode } from "./internal/public-config";
import {
  appearancePatchSchema,
  createAppearanceSchema,
  DEFAULT_POWERED_BY_NAME,
  DEFAULT_POWERED_BY_URL,
  defaultBrandingSchema,
  type AppearancePatch,
  type CreateAppearanceInput,
  type DefaultBrandingInput,
} from "./internal/rules";
import { defaultTexts, initialTexts, LANGUAGES, type AppearanceTexts, type TextsPatchValues } from "./internal/texts";
import { appAppearances, appDefaults, appImages } from "./schema";

export interface PoweredBy {
  mode: PoweredByMode;
  /** Set only for `override`. */
  name: string | null;
  url: string | null;
}

/** An appearance as the editor shows it. */
export interface Appearance {
  id: string;
  botId: string;
  clientId: string;
  name: string;
  domains: string[];
  accent: string;
  theme: "light" | "dark" | "auto";
  position: "left" | "right";
  radius: "sm" | "md" | "lg";
  languages: string[];
  texts: AppearanceTexts;
  poweredBy: PoweredBy;
  /** Version of each image that exists (it names `/appearance-images/<id>/<kind>?v=<version>`), null for one that does not. */
  imageVersions: Record<ImageKind, number | null>;
  createdAt: Date;
  updatedAt: Date;
}

export interface AppearanceSummary {
  id: string;
  botId: string;
  name: string;
  domains: string[];
  accent: string;
  createdAt: Date;
}

const IMAGE_KINDS: readonly string[] = ["logo", "avatar"];

const listSchema = z.strictObject({
  // Not shape-checked here: a malformed id gets the empty page of an unknown bot.
  botId: z.string().max(128),
  cursor: z.string().max(512).optional(),
  limit: pageLimitSchema,
});

export type ListAppearancesInput = z.input<typeof listSchema>;

const subject = (id: string, clientId: string) => ({ type: "appearance", id, clientId });

/**
 * Runs a command on one appearance, locked. A malformed id, an unknown one and one of another
 * client are all NotFoundError for a client user.
 */
async function withAppearance<T>(
  scope: Scope,
  id: string,
  run: (tx: Executor, row: typeof appAppearances.$inferSelect) => Promise<T>,
): Promise<T> {
  if (!isUuid(id)) throw new NotFoundError();
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(appAppearances).where(eq(appAppearances.id, id)).for("update");
    if (!row || (scope.kind === "client" && row.clientId !== scope.clientId)) throw new NotFoundError();
    return run(tx, row);
  });
}

async function imageVersions(db: Executor, appearanceId: string): Promise<Record<ImageKind, number | null>> {
  const rows = await db
    .select({ kind: appImages.kind, version: appImages.version })
    .from(appImages)
    .where(and(eq(appImages.appearanceId, appearanceId), isNotNull(appImages.bytes)));
  return {
    logo: rows.find((row) => row.kind === "logo")?.version ?? null,
    avatar: rows.find((row) => row.kind === "avatar")?.version ?? null,
  };
}

async function readDefaults(db: Executor = getDb()): Promise<{ name: string; url: string }> {
  const [row] = await db.select({ name: appDefaults.poweredByName, url: appDefaults.poweredByUrl }).from(appDefaults);
  return { name: row?.name ?? DEFAULT_POWERED_BY_NAME, url: row?.url ?? DEFAULT_POWERED_BY_URL };
}

/** A copy of `target` with the fields `patch` names; one explicitly set to undefined counts as absent. */
function assignDefined<T extends object>(target: T, patch: Partial<T>): T {
  const copy = { ...target };
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const value = patch[key];
    if (value !== undefined) copy[key] = value;
  }
  return copy;
}

/** The stored texts with a patch laid over them: per language, the fields it names. */
function mergeTexts(current: AppearanceTexts, patch: TextsPatchValues | undefined): AppearanceTexts {
  if (patch === undefined) return current;
  const merged = { ...current };
  for (const language of LANGUAGES) {
    const fields = patch[language];
    if (fields !== undefined) merged[language] = assignDefined(current[language], fields);
  }
  return merged;
}

/**
 * Creates an appearance of a bot, with the default texts in every language and `input.texts`, if any,
 * laid over them exactly as an update would. All or nothing: invalid texts create no appearance.
 */
export async function createAppearance(scope: Scope, botId: string, input: CreateAppearanceInput): Promise<{ id: string }> {
  assertAdmin(scope);
  const values = parseInput(createAppearanceSchema, input);
  const owner = await ownerOf(botId);
  if (owner === null) throw new NotFoundError();
  // Like createBot: a client that is archived gets no new appearances. Checked outside the insert's
  // transaction (another core's table), so an archive in between lets one through; publication still hides it.
  if ((await clientStatus(owner.clientId)) === "archived") throw new ConflictError("client_archived");
  return getDb().transaction(async (tx) => {
    const { poweredBy, texts, ...style } = values;
    const [created] = await tx
      .insert(appAppearances)
      .values({
        ...style,
        botId,
        clientId: owner.clientId,
        languages: [...LANGUAGES],
        texts: mergeTexts(initialTexts(), texts),
        poweredByMode: poweredBy.mode,
        poweredByName: poweredBy.name,
        poweredByUrl: poweredBy.url,
      })
      .returning({ id: appAppearances.id });
    if (!created) throw new Error("insert returned no row");
    await record(
      actorOf(scope),
      subject(created.id, owner.clientId),
      { action: "appearance.create", fields: ["name", "domains", "accent", "theme", "position", "radius", "poweredBy", "texts"] },
      tx,
    );
    return { id: created.id };
  });
}

/**
 * Changes the given fields; absent ones keep their value, never cleared. The admin may change
 * everything; a client user, of its own client, only `texts`: any other key is ForbiddenError.
 * Changing nothing records nothing.
 */
export async function updateAppearance(scope: Scope, id: string, patch: AppearancePatch): Promise<void> {
  if (scope.kind === "client" && typeof patch === "object" && patch !== null) {
    if (Object.entries(patch).some(([key, value]) => key !== "texts" && value !== undefined)) throw new ForbiddenError();
  }
  const values = parseInput(appearancePatchSchema, patch);
  await withAppearance(scope, id, async (tx, row) => {
    const current = {
      name: row.name,
      domains: row.domains,
      accent: row.accent,
      theme: row.theme,
      position: row.position,
      radius: row.radius,
      poweredBy: { mode: row.poweredByMode, name: row.poweredByName, url: row.poweredByUrl },
      texts: row.texts,
    };
    const next = {
      name: values.name ?? current.name,
      domains: values.domains ?? current.domains,
      accent: values.accent ?? current.accent,
      theme: values.theme ?? current.theme,
      position: values.position ?? current.position,
      radius: values.radius ?? current.radius,
      poweredBy: values.poweredBy ?? current.poweredBy,
      texts: mergeTexts(current.texts, values.texts),
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((field) => !isDeepStrictEqual(next[field], current[field]));
    if (changed.length === 0) return;
    await tx
      .update(appAppearances)
      .set({
        name: next.name,
        domains: next.domains,
        accent: next.accent,
        theme: next.theme,
        position: next.position,
        radius: next.radius,
        poweredByMode: next.poweredBy.mode,
        poweredByName: next.poweredBy.name,
        poweredByUrl: next.poweredBy.url,
        texts: next.texts,
        updatedAt: sql`now()`,
      })
      .where(eq(appAppearances.id, id));
    await record(actorOf(scope), subject(id, row.clientId), { action: "appearance.update", fields: changed }, tx);
  });
}

/**
 * Sets (or, with null, removes) the logo or the avatar: PNG, JPEG or WebP up to 256 KB, checked by
 * its bytes and not only its declared type; a failure is an InvalidInputError on the field `logo`
 * or `avatar`. Admin and the owning client user. Every change bumps the image's version.
 */
export async function setAppearanceImage(
  scope: Scope,
  id: string,
  kind: ImageKind,
  image: { bytes: Uint8Array; type: string } | null,
): Promise<void> {
  if (!IMAGE_KINDS.includes(kind)) throw new InvalidInputError({ kind: "invalid" });
  const valid = image === null ? null : validateImage(image, kind);
  await withAppearance(scope, id, async (tx, row) => {
    if (valid !== null) {
      await tx
        .insert(appImages)
        .values({ appearanceId: id, kind, bytes: valid.bytes, type: valid.type })
        .onConflictDoUpdate({
          target: [appImages.appearanceId, appImages.kind],
          set: { bytes: valid.bytes, type: valid.type, version: sql`${appImages.version} + 1`, updatedAt: sql`now()` },
        });
    } else {
      const removed = await tx
        .update(appImages)
        .set({ bytes: null, type: null, version: sql`${appImages.version} + 1`, updatedAt: sql`now()` })
        .where(and(eq(appImages.appearanceId, id), eq(appImages.kind, kind), isNotNull(appImages.bytes)))
        .returning({ kind: appImages.kind });
      if (removed.length === 0) return;
    }
    await record(
      actorOf(scope),
      subject(id, row.clientId),
      { action: valid === null ? "appearance.image_remove" : "appearance.image_set", fields: [kind] },
      tx,
    );
  });
}

/** The appearances of one bot, newest first: the admin sees any bot's, a client user only its own bots'. */
export async function listAppearances(scope: Scope, input: ListAppearancesInput): Promise<Page<AppearanceSummary>> {
  const { botId, cursor, limit } = parseInput(listSchema, input);
  if (!isUuid(botId)) return { items: [], nextCursor: null, total: 0 };
  const filter = and(eq(appAppearances.botId, botId), scope.kind === "client" ? eq(appAppearances.clientId, scope.clientId) : undefined);
  const scopeKey = scope.kind === "client" ? scope.clientId : undefined;
  const db = getDb();
  const [rows, [totalRow]] = await Promise.all([
    db
      .select({
        id: appAppearances.id,
        botId: appAppearances.botId,
        name: appAppearances.name,
        domains: appAppearances.domains,
        accent: appAppearances.accent,
        createdAt: appAppearances.createdAt,
        cursorAt: cursorAt(appAppearances.createdAt),
      })
      .from(appAppearances)
      .where(and(filter, afterCursor(appAppearances.createdAt, appAppearances.id, cursor, scopeKey, isUuid)))
      .orderBy(desc(appAppearances.createdAt), desc(appAppearances.id))
      .limit(limit + 1),
    db.select({ total: count() }).from(appAppearances).where(filter),
  ]);
  return toPage(rows, limit, totalRow?.total ?? 0, ({ cursorAt: _cursor, ...summary }) => summary, scopeKey);
}

const ofBotsSchema = z.strictObject({
  botIds: z.array(z.string().max(128)).max(200),
  perBot: pageLimitSchema,
});

export type AppearancesOfBotsInput = z.input<typeof ofBotsSchema>;

/**
 * The newest appearances of each named bot (up to `perBot`, in the order of `listAppearances`), in one
 * read for a whole page of bots. A client user only gets its own bots', whatever ids it names. A bot
 * with none is absent (read it as an empty list); a malformed id gets nothing, like an unknown one or
 * one the scope cannot see.
 */
export async function appearancesOfBots(scope: Scope, input: AppearancesOfBotsInput): Promise<Record<string, AppearanceSummary[]>> {
  const { botIds, perBot } = parseInput(ofBotsSchema, input);
  const named = botIds.filter(isUuid);
  if (named.length === 0) return {};
  const db = getDb();
  const ranked = db
    .select({
      id: appAppearances.id,
      botId: appAppearances.botId,
      name: appAppearances.name,
      domains: appAppearances.domains,
      accent: appAppearances.accent,
      createdAt: appAppearances.createdAt,
      position: sql<number>`(row_number() over (partition by ${appAppearances.botId} order by ${appAppearances.createdAt} desc, ${appAppearances.id} desc))::int`.as("position"),
    })
    .from(appAppearances)
    .where(and(inArray(appAppearances.botId, named), scope.kind === "client" ? eq(appAppearances.clientId, scope.clientId) : undefined))
    .as("ranked");
  const rows = await db.select().from(ranked).where(lte(ranked.position, perBot)).orderBy(ranked.botId, ranked.position);
  const found: Record<string, AppearanceSummary[]> = {};
  for (const { position: _position, ...summary } of rows) (found[summary.botId] ??= []).push(summary);
  return found;
}

/** One appearance with everything the editor needs; null for a malformed, unknown or another client's id. */
export async function getAppearance(scope: Scope, id: string): Promise<Appearance | null> {
  if (!isUuid(id)) return null;
  const db = getDb();
  const [row] = await db
    .select()
    .from(appAppearances)
    .where(and(eq(appAppearances.id, id), scope.kind === "client" ? eq(appAppearances.clientId, scope.clientId) : undefined));
  if (!row) return null;
  return {
    id: row.id,
    botId: row.botId,
    clientId: row.clientId,
    name: row.name,
    domains: row.domains,
    accent: row.accent,
    theme: row.theme,
    position: row.position,
    radius: row.radius,
    languages: row.languages,
    texts: row.texts,
    poweredBy: { mode: row.poweredByMode, name: row.poweredByName, url: row.poweredByUrl },
    imageVersions: await imageVersions(db, id),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The Powered by that appearances in `inherit` mode show: the instance's, or BubbleChat's own when never set. */
export async function getDefaultBranding(scope: Scope): Promise<{ name: string; url: string }> {
  assertAdmin(scope);
  return readDefaults();
}

/** Sets the default Powered by, always as a pair: a name and an https link, or `{ name: null, url: null }` to restore the built-in one. */
export async function setDefaultBranding(scope: Scope, input: DefaultBrandingInput): Promise<void> {
  assertAdmin(scope);
  const next = parseInput(defaultBrandingSchema, input);
  await getDb().transaction(async (tx) => {
    await tx.insert(appDefaults).values({ id: 1 }).onConflictDoNothing();
    const [current] = await tx
      .select({ name: appDefaults.poweredByName, url: appDefaults.poweredByUrl })
      .from(appDefaults)
      .where(eq(appDefaults.id, 1))
      .for("update");
    if (!current) throw new Error("app_defaults row missing after insert");
    const changed = (["name", "url"] as const).filter((field) => next[field] !== current[field]);
    if (changed.length === 0) return;
    await tx
      .update(appDefaults)
      .set({ poweredByName: next.name, poweredByUrl: next.url, updatedAt: sql`now()` })
      .where(eq(appDefaults.id, 1));
    await record(actorOf(scope), { type: "appearances.defaults", id: "1" }, { action: "appearances.default_branding", fields: changed }, tx);
  });
}

/** An image for its public route, or null: logos and avatars are public on the client's site, so no scope. */
export async function appearanceImage(id: string, kind: string): Promise<{ bytes: Uint8Array; type: ImageType; version: number } | null> {
  if (!isUuid(id) || !IMAGE_KINDS.includes(kind)) return null;
  const [row] = await getDb()
    .select({ bytes: appImages.bytes, type: appImages.type, version: appImages.version })
    .from(appImages)
    .where(and(eq(appImages.appearanceId, id), eq(appImages.kind, kind as ImageKind)));
  return row?.bytes && row.type ? { bytes: row.bytes, type: row.type as ImageType, version: row.version } : null;
}

/**
 * The widget's gate: the appearance a request's `Origin` may use, or null. An unknown or malformed
 * appearance id gets exactly the answer of an origin that is not authorized.
 */
export async function authorizeOrigin(
  appearanceId: string,
  origin: string | null | undefined,
): Promise<{ appearanceId: string; botId: string; clientId: string } | null> {
  if (!isUuid(appearanceId)) return null;
  const [row] = await getDb()
    .select({ id: appAppearances.id, botId: appAppearances.botId, clientId: appAppearances.clientId, domains: appAppearances.domains })
    .from(appAppearances)
    .where(eq(appAppearances.id, appearanceId));
  if (!row || !originMatches(row.domains, origin, { development: process.env.NODE_ENV !== "production" })) return null;
  // The stored id, not the one received: a uuid in capitals must not give a second key for the same appearance.
  return { appearanceId: row.id, botId: row.botId, clientId: row.clientId };
}

/**
 * What the widget receives, without `status` (publication adds it); null for an unknown appearance.
 * `language` is fitted to the appearance's languages.
 */
export async function publicConfig(appearanceId: string, language: string): Promise<AppearancePublicConfig | null> {
  if (!isUuid(appearanceId)) return null;
  const db = getDb();
  const [row] = await db.select().from(appAppearances).where(eq(appAppearances.id, appearanceId));
  if (!row) return null;
  const [versions, defaults] = await Promise.all([imageVersions(db, appearanceId), readDefaults(db)]);
  return toPublicConfig(
    {
      id: row.id,
      name: row.name,
      accent: row.accent,
      theme: row.theme,
      position: row.position,
      radius: row.radius,
      languages: row.languages,
      texts: row.texts,
      poweredBy: { mode: row.poweredByMode, name: row.poweredByName, url: row.poweredByUrl },
      imageVersions: versions,
    },
    defaults,
    language,
    getEnv().BUBBLECHAT_PUBLIC_URL,
  );
}

/**
 * What `agent` puts in the prompt: the brand name (the appearance's `name`, the same value as
 * `brand.name` of the public config) and the appearance's language closest to the requested one.
 * Null for a malformed or unknown id. Read by id, with no scope: the widget has none (APP-D13).
 */
export async function brandFor(appearanceId: string, language: unknown): Promise<{ brandName: string; language: string } | null> {
  if (!isUuid(appearanceId)) return null;
  const [row] = await getDb()
    .select({ name: appAppearances.name, languages: appAppearances.languages })
    .from(appAppearances)
    .where(eq(appAppearances.id, appearanceId));
  return row ? { brandName: row.name, language: fitLanguage(language, row.languages) } : null;
}

export interface StatusMessages {
  botId: string;
  clientId: string;
  /** The fitted language the messages are in. */
  language: string;
  messages: { paused: string; unavailable: string; limit_reached: string };
}

/**
 * The visitor-facing texts of the non-active public states, in the appearance's language closest to
 * the requested one, with the owning bot and client for `publication`. A stored text that is empty
 * after `trim()` falls back to the default of that language. Null for a malformed or unknown id.
 */
export async function statusMessages(appearanceId: string, language: unknown): Promise<StatusMessages | null> {
  if (!isUuid(appearanceId)) return null;
  const [row] = await getDb()
    .select({ botId: appAppearances.botId, clientId: appAppearances.clientId, languages: appAppearances.languages, texts: appAppearances.texts })
    .from(appAppearances)
    .where(eq(appAppearances.id, appearanceId));
  if (!row) return null;
  const fitted = fitLanguage(language, row.languages);
  const fallback = isLanguage(fitted) ? defaultTexts[fitted].stored : defaultTexts[LANGUAGES[0]].stored;
  const stored = isLanguage(fitted) ? row.texts[fitted] : undefined;
  return {
    botId: row.botId,
    clientId: row.clientId,
    language: fitted,
    messages: {
      paused: stored?.statusPaused.trim() || fallback.statusPaused,
      unavailable: stored?.statusUnavailable.trim() || fallback.statusUnavailable,
      limit_reached: stored?.statusLimit.trim() || fallback.statusLimit,
    },
  };
}

export interface ContactNotice {
  /** The fitted language the text is in. */
  language: string;
  /** Never empty. */
  text: string;
  /** The https privacy link of that language, when the appearance has one. */
  privacyUrl?: string;
}

/**
 * The notice `agent` shows before the visitor leaves contact data, in the appearance's language closest to
 * the requested one. A stored text that is empty after `trim()` falls back to the default of that language,
 * so it is never empty. Null for a malformed or unknown id. Read by id, with no scope: the widget has none.
 */
export async function contactNotice(appearanceId: string, language: unknown): Promise<ContactNotice | null> {
  if (!isUuid(appearanceId)) return null;
  const [row] = await getDb()
    .select({ languages: appAppearances.languages, texts: appAppearances.texts })
    .from(appAppearances)
    .where(eq(appAppearances.id, appearanceId));
  if (!row) return null;
  const fitted = fitLanguage(language, row.languages);
  const fallback = isLanguage(fitted) ? defaultTexts[fitted].stored : defaultTexts[LANGUAGES[0]].stored;
  const stored = isLanguage(fitted) ? row.texts[fitted] : undefined;
  const privacyUrl = stored?.privacyUrl.trim();
  return { language: fitted, text: stored?.contactNotice.trim() || fallback.contactNotice, ...(privacyUrl ? { privacyUrl } : {}) };
}

/** The `<script>` tag a client pastes into its site. The id must be a uuid, so nothing else lands in the markup. */
export function embedSnippet(appearanceId: string): string {
  if (!isUuid(appearanceId)) throw new NotFoundError();
  return `<script src="${getEnv().BUBBLECHAT_PUBLIC_URL}/widget.js" data-appearance="${appearanceId}" async></script>`;
}
