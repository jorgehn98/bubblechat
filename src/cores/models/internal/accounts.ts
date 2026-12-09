import { timingSafeEqual } from "node:crypto";

import { and, eq, inArray, isNotNull, ne, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { record as audit } from "@/platform/audit";
import { getEnv } from "@/platform/config/env";
import { decrypt, DecryptError, encrypt } from "@/platform/crypto";
import { getDb, isUniqueViolation, safeErrorCode, type Db, type Executor } from "@/platform/db";
import { actorOf, assertAdmin, ConflictError, DomainError, InvalidInputError, parseInput, type Scope } from "@/platform/domain";
import { record as recordEvent, type IdRecord } from "@/platform/events";
import { idSchema } from "@/platform/events/codes";
import { sendJob, type JobMeta, type JobOptions } from "@/platform/jobs";

import { mdlClientAccounts } from "../schema";
import { invalidateClient } from "./budget-cache";
import { createKey, createWorkspace, deleteKey, findWorkspace, inspectKey, isRetryable, ManagementError, setKeyDisabled } from "./management";
import { keyAad } from "./transport";
import { current, proposed } from "./upsert";

export const provisionAccountJob = {
  name: "models.provision-account",
  // `stately`: one job per state per client, so a retry from the panel while one is queued or running
  // merges into it. About five attempts over some minutes (30 s, doubling with jitter), then `failed`.
  // expireInSeconds covers the three requests of a run (10 s each) with margin.
  options: { policy: "stately", retryLimit: 5, retryDelay: 30, retryBackoff: true, expireInSeconds: 120 },
} as const satisfies { name: string; options: JobOptions };

const SLUG_MAX = 50;
const SLUG_PREFIX = "bc-";
const MAX_SLUG_ATTEMPTS = 20;

/** An event never fails the command or the job that records it (the platform logs a failed write). */
async function note(level: "info" | "warn" | "error", code: string, clientId: string, data: IdRecord = {}): Promise<void> {
  await recordEvent({ level, code, clientId, subjectType: "client_account", subjectId: clientId, data });
}

const auditSubject = (clientId: string) => ({ type: "client_account", id: clientId, clientId });

// ---------------------------------------------------------------- slug

const trimDashes = (value: string) => value.replace(/^-+|-+$/g, "");

/** `bc-<slug of the name>`: ASCII lowercase letters, digits and single dashes, at most 50 characters. */
export function workspaceSlugBase(name: string, clientId: string): string {
  const slug = trimDashes(
    name
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-"),
  );
  const fallback = clientId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8) || "client";
  return trimDashes(`${SLUG_PREFIX}${slug || fallback}`.slice(0, SLUG_MAX));
}

/** The n-th candidate: the base, then `-2`, `-3`… still within 50 characters. */
export function slugCandidate(base: string, n: number): string {
  if (n <= 1) return base;
  const suffix = `-${n}`;
  return `${trimDashes(base.slice(0, SLUG_MAX - suffix.length))}${suffix}`;
}

/** The first candidate that no other client's account uses. */
async function freeSlug(db: Executor, clientId: string, base: string): Promise<string> {
  const candidates = Array.from({ length: MAX_SLUG_ATTEMPTS }, (_, index) => slugCandidate(base, index + 1));
  const taken = await db.execute<{ slug: string }>(
    sql`select workspace_slug as slug from mdl_client_accounts where client_id <> ${clientId} and workspace_slug in (${sql.join(candidates.map((slug) => sql`${slug}`), sql`, `)})`,
  );
  const used = new Set([...taken].map((row) => row.slug));
  const free = candidates.find((slug) => !used.has(slug));
  // Twenty clients with the same name: the id makes it unique.
  const id = clientId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return free ?? `${trimDashes(base.slice(0, SLUG_MAX - id.length - 1))}-${id}`;
}

// ---------------------------------------------------------------- provisionClientAccount

const provisionSchema = z.strictObject({
  clientId: idSchema,
  clientName: z.string("invalid").trim().min(1, "required").max(200, "too_long"),
  // Plan B (decision 0015): the id of a workspace the admin created by hand.
  workspaceId: z
    .string("invalid")
    .trim()
    .regex(/^(?!\.+$)[A-Za-z0-9_.-]{1,128}$/, "invalid")
    .optional(),
});

const existing = (column: Parameters<typeof current>[1]): SQL => current(mdlClientAccounts, column);

/**
 * Leaves the client's account `pending` and queues the job that creates its workspace and key, so the
 * caller does not wait for an external API. Without `OPENROUTER_MANAGEMENT_KEY` it does nothing and the
 * client keeps using the instance key. A retry (`failed` or still `pending`) uses the same call; an
 * account that already has a key is a ConflictError.
 */
export async function provisionClientAccount(
  scope: Scope,
  input: { clientId: string; clientName: string; workspaceId?: string },
): Promise<{ queued: boolean }> {
  assertAdmin(scope);
  const { clientId, clientName, workspaceId } = parseInput(provisionSchema, input);
  if (!getEnv().OPENROUTER_MANAGEMENT_KEY) return { queued: false };

  const db = getDb();
  const base = workspaceSlugBase(clientName, clientId);
  for (let attempt = 0; ; attempt++) {
    try {
      const reserved = await db.transaction(async (tx) => {
        const slug = await freeSlug(tx, clientId, base);
        const rows = await tx
          .insert(mdlClientAccounts)
          // With a workspace given by hand the slug is not the workspace's: it is only how the job finds or
          // creates one by name, so there is none to keep.
          .values({ clientId, source: "managed", status: "pending", workspaceSlug: workspaceId === undefined ? slug : null, workspaceId: workspaceId ?? null })
          .onConflictDoUpdate({
            target: mdlClientAccounts.clientId,
            set: {
              source: "managed",
              status: "pending",
              lastErrorCode: null,
              workspaceSlug: sql`case when ${proposed(mdlClientAccounts.workspaceId)} is not null or (${existing(mdlClientAccounts.workspaceId)} is not null and ${existing(mdlClientAccounts.workspaceSlug)} is null) then null else coalesce(${existing(mdlClientAccounts.workspaceSlug)}, ${proposed(mdlClientAccounts.workspaceSlug)}) end`,
              workspaceId: sql`coalesce(${proposed(mdlClientAccounts.workspaceId)}, ${existing(mdlClientAccounts.workspaceId)})`,
              updatedAt: sql`now()`,
            },
            // An account that already has a key is not provisioned again: its key would be orphaned.
            setWhere: sql`${existing(mdlClientAccounts.keyEnc)} is null`,
          })
          .returning({ clientId: mdlClientAccounts.clientId });
        if (rows.length === 0) return false;
        await audit(actorOf(scope), auditSubject(clientId), { action: "models.provision_account", fields: workspaceId ? ["clientId", "workspaceId"] : ["clientId"] }, tx);
        return true;
      });
      if (!reserved) throw new ConflictError("account_exists");
      break;
    } catch (error) {
      // Two clients with the same name reserved the same slug at once: the second tries the next one.
      if (isUniqueViolation(error, "mdl_client_accounts_workspace_slug_key") && attempt < 3) continue;
      throw error;
    }
  }
  invalidateClient(clientId);

  try {
    await sendJob(provisionAccountJob.name, { clientId }, { singletonKey: clientId });
    return { queued: true };
  } catch (error) {
    // The queue is down: say so on the account instead of leaving it pending with nothing to run it.
    console.error(`Account of client ${clientId} could not be queued: ${safeErrorCode(error)}`);
    await db
      .update(mdlClientAccounts)
      .set({ status: "failed", lastErrorCode: "enqueue_failed", updatedAt: new Date() })
      // Only while nothing else has taken the account over (a pasted key, the job itself).
      .where(pendingManaged(clientId));
    invalidateClient(clientId);
    return { queued: false };
  }
}

// ---------------------------------------------------------------- models.provision-account

/** Thrown to make pg-boss retry: the message is the code alone, which is all the job's log and output keep. */
class ProvisionRetry extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ProvisionRetry";
  }
}

type Step = "workspace" | "key" | "store";

/** The row the job may still change: nothing else (a pasted key, a retry) has taken the account over. */
const pendingManaged = (clientId: string): SQL | undefined =>
  and(eq(mdlClientAccounts.clientId, clientId), eq(mdlClientAccounts.status, "pending"), eq(mdlClientAccounts.source, "managed"));

/** Ends the provisioning for good and records why, unless the account was changed meanwhile. */
async function markFailed(db: Db, clientId: string, code: string): Promise<void> {
  const rows = await db
    .update(mdlClientAccounts)
    .set({ status: "failed", lastErrorCode: code, updatedAt: new Date() })
    .where(pendingManaged(clientId))
    .returning({ clientId: mdlClientAccounts.clientId });
  invalidateClient(clientId);
  if (rows.length > 0) await note("error", "models.account_provision_failed", clientId, { code });
}

/** The code a failure of a step is stored with, and whether another attempt may fix it. */
function classify(error: unknown, step: Step): { code: string; retry: boolean } {
  if (!(error instanceof ManagementError)) return { code: "internal_error", retry: true };
  let code = error.code;
  if (code === "http_401") code = "management_unauthorized";
  else if (code === "http_403") code = step === "workspace" ? "workspace_forbidden" : "management_forbidden";
  return { code, retry: isRetryable(error.code) };
}

async function discardKey(clientId: string, hash: string): Promise<void> {
  try {
    await deleteKey(hash);
  } catch (error) {
    // The key stays in OpenRouter without an owner here: only its hash (an identifier) and a code are logged.
    console.error(`The key ${hash} of client ${clientId} could not be deleted: ${error instanceof ManagementError ? error.code : safeErrorCode(error)}`);
  }
}

/**
 * The `models.provision-account` job: a state machine over the account row that creates the client's
 * workspace (found by slug first) and a key in it, and stores the key encrypted. Idempotent: only a
 * `pending` managed account is worked, the workspace id is stored as soon as it is known, and the key and
 * its row are written together. If the key cannot be stored it is deleted in OpenRouter by its hash and
 * the job retries. A 401 or 403, or a bad request, ends in `failed` without a retry; a 429, 5xx, timeout or
 * network error retries, and on the last attempt ends in `failed` with its code.
 *
 * Known limit: a crash between creating the key and writing the row leaves a key in OpenRouter that
 * nothing here knows about (MDL-D13).
 */
export async function provisionAccount(data: IdRecord, meta: JobMeta): Promise<void> {
  const parsedId = idSchema.safeParse(data.clientId);
  if (!parsedId.success) return;
  const clientId = parsedId.data;
  const db = getDb();
  const [row] = await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId));
  if (!row || row.status !== "pending" || row.source !== "managed") return;

  let step: Step = "workspace";
  try {
    let workspaceId = row.workspaceId;
    if (workspaceId === null) {
      if (row.workspaceSlug === null) return await markFailed(db, clientId, "workspace_slug_missing");
      workspaceId = (await findWorkspace(row.workspaceSlug)) ?? (await createWorkspace(row.workspaceSlug));
      const saved = await db
        .update(mdlClientAccounts)
        .set({ workspaceId, updatedAt: new Date() })
        .where(pendingManaged(clientId))
        .returning({ clientId: mdlClientAccounts.clientId });
      if (saved.length === 0) return;
    }

    step = "key";
    const created = await createKey(`bubblechat ${clientId}`, workspaceId);

    step = "store";
    let stored: { clientId: string }[];
    try {
      stored = await db
        .update(mdlClientAccounts)
        .set({
          keyEnc: encrypt(created.key, keyAad(clientId)),
          keyHash: created.hash,
          keyLabel: created.label,
          keySetAt: sql`now()`,
          status: "ready",
          lastErrorCode: null,
          updatedAt: new Date(),
        })
        .where(pendingManaged(clientId))
        .returning({ clientId: mdlClientAccounts.clientId });
    } catch (error) {
      await discardKey(clientId, created.hash);
      throw error;
    }
    if (stored.length === 0) {
      // The account was replaced meanwhile (a pasted key, say): the key just made has no owner.
      await discardKey(clientId, created.hash);
      return;
    }
    invalidateClient(clientId);
    await note("info", "models.account_provisioned", clientId, { workspaceId });
  } catch (error) {
    const { code, retry } = classify(error, step);
    console.error(`Account of client ${clientId} not provisioned (${step}): ${code}`);
    if (retry && meta.retryCount < meta.retryLimit) throw new ProvisionRetry(code);
    await markFailed(db, clientId, code);
  }
}

// ---------------------------------------------------------------- setManualKey

const manualKeySchema = z.strictObject({
  clientId: idSchema,
  key: z
    .string("invalid")
    .trim()
    .min(20, "too_short")
    .max(300, "too_long")
    .regex(/^[^\s\p{Cc}]+$/u, "invalid"),
});

const sameKey = (one: string, other: string): boolean => {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Whether the key is the instance's or another client's. Reconciliation takes a pasted key's whole spend as the
 * client's (MDL-D19), so a shared one would bill each with the others'. There are few accounts: each stored key is
 * decrypted and compared; one that does not decrypt takes no part.
 */
async function keyInUse(db: Db, clientId: string, key: string): Promise<boolean> {
  const rows = await db
    .select({ clientId: mdlClientAccounts.clientId, keyEnc: mdlClientAccounts.keyEnc })
    .from(mdlClientAccounts)
    .where(and(ne(mdlClientAccounts.clientId, clientId), isNotNull(mdlClientAccounts.keyEnc)));
  const stored = rows.flatMap((row) => {
    try {
      return [decrypt(row.keyEnc as string, keyAad(row.clientId))];
    } catch (error) {
      if (!(error instanceof DecryptError)) throw error;
      return [];
    }
  });
  const instance = getEnv().OPENROUTER_API_KEY?.trim();
  return [...stored, ...(instance ? [instance] : [])].some((other) => sameKey(other, key));
}

/**
 * Stores a key the admin pasted for a client. It is checked with `GET /key` (no credit is spent) before
 * anything is written; a management key is refused. Errors name the problem (`invalid_key`,
 * `management_key_rejected`, `check_failed`, `key_in_use`) and never carry the key. It replaces any earlier account of
 * the client; a key OpenRouter made for a managed account stays there until someone deletes it.
 */
export async function setManualKey(scope: Scope, input: { clientId: string; key: string }): Promise<void> {
  assertAdmin(scope);
  const { clientId, key } = parseInput(manualKeySchema, input);
  if (await keyInUse(getDb(), clientId, key)) throw new InvalidInputError({ key: "key_in_use" });
  let info;
  try {
    info = await inspectKey(key);
  } catch (error) {
    const code = error instanceof ManagementError ? error.code : "";
    throw new InvalidInputError({ key: code === "http_401" || code === "http_403" ? "invalid_key" : "check_failed" });
  }
  if (info.isManagement) throw new InvalidInputError({ key: "management_key_rejected" });

  // The driver's error carries the query parameters, that is, the encrypted key and the label: only a code leaves.
  let retired: string | null = null;
  try {
    const keyEnc = encrypt(key, keyAad(clientId));
    retired = await getDb().transaction(async (tx) => {
      const [old] = await tx.select({ source: mdlClientAccounts.source, keyHash: mdlClientAccounts.keyHash }).from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId)).for("update");
      const values = {
        source: "manual",
        status: "ready",
        keyEnc,
        keyHash: null,
        keyLabel: info.label,
        keySetAt: sql`now()`,
        disabledAt: null,
        workspaceId: info.workspaceId,
        lastErrorCode: null,
        updatedAt: new Date(),
      } as const;
      await tx
        .insert(mdlClientAccounts)
        .values({ clientId, ...values })
        .onConflictDoUpdate({ target: mdlClientAccounts.clientId, set: values });
      await audit(actorOf(scope), auditSubject(clientId), { action: "models.set_manual_key", fields: ["clientId", "key"] }, tx);
      return old?.source === "managed" ? old.keyHash : null;
    });
  } catch (error) {
    console.error(`The key of client ${clientId} could not be stored: ${safeErrorCode(error)}`);
    throw new DomainError("key_store_failed");
  }
  invalidateClient(clientId);

  // The key the app made for the account it replaces would stay valid in OpenRouter with nobody using it:
  // switch it off. Best effort, and never a reason to fail a key that is already stored.
  if (retired !== null) {
    try {
      await setKeyDisabled(retired, true);
    } catch (error) {
      await note("warn", "models.account_key_toggle_failed", clientId, { action: "retire", code: error instanceof ManagementError ? error.code : "internal_error" });
    }
  }
}

// ---------------------------------------------------------------- setClientKeyEnabled

/**
 * Switches the client's key off (the client is archived) or on (it is restored). Never throws for what
 * OpenRouter does: a failed `PATCH` leaves an event and a code on the account, and `ok` says it. Only a
 * `ready` account is disabled and only a `disabled` one is enabled; a `pending` or `failed` account has no
 * key to switch and is left as it is. A manual key has no hash, so only the local status changes: the
 * app stops using it, and the key itself stays valid in OpenRouter. A disabled account makes the bots of
 * the client unavailable.
 */
export async function setClientKeyEnabled(scope: Scope, input: { clientId: string; enabled: boolean }): Promise<{ ok: boolean }> {
  assertAdmin(scope);
  const { clientId, enabled } = parseInput(z.strictObject({ clientId: idSchema, enabled: z.boolean("invalid") }), input);
  const db = getDb();
  const [row] = await db.select().from(mdlClientAccounts).where(eq(mdlClientAccounts.clientId, clientId));
  const applies = row !== undefined && (enabled ? row.status === "disabled" : row.status === "ready" || row.status === "disabled");
  if (!applies) return { ok: true };

  let failure: string | undefined;
  if (row.source === "managed" && row.keyHash !== null) {
    try {
      await setKeyDisabled(row.keyHash, !enabled);
    } catch (error) {
      failure = error instanceof ManagementError ? error.code : "internal_error";
    }
  }
  const action = enabled ? "enable" : "disable";
  // Disabling always takes effect here; enabling only when OpenRouter agreed, so a key it still refuses is never used.
  const status = enabled && failure === undefined ? "ready" : "disabled";
  // The row is written only if it is still the one that was read (same key, still ready or disabled), and its
  // audit entry commits with it. If something replaced the account meanwhile (a pasted key, a retry), that
  // newer state stands: nothing more is written, and `ok` still says what OpenRouter answered.
  const written = await db.transaction(async (tx) => {
    const rows = await tx
      .update(mdlClientAccounts)
      .set({
        status,
        // The first time it was switched off, until it is on again.
        disabledAt: status === "disabled" ? sql`coalesce(${mdlClientAccounts.disabledAt}, now())` : null,
        // A pasted key stays valid while off and may have been spent elsewhere: reconciliation starts over (MDL-D19).
        ...(status === "ready" && row.source === "manual" ? { keySetAt: sql`now()` } : {}),
        lastErrorCode: failure === undefined ? null : `${action}_failed`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(mdlClientAccounts.clientId, clientId),
          eq(mdlClientAccounts.source, row.source),
          inArray(mdlClientAccounts.status, ["ready", "disabled"]),
          sql`${mdlClientAccounts.keyHash} is not distinct from ${row.keyHash}`,
        ),
      )
      .returning({ clientId: mdlClientAccounts.clientId });
    if (rows.length === 0) return false;
    await audit(actorOf(scope), auditSubject(clientId), { action: "models.set_client_key_enabled", fields: ["enabled"] }, tx);
    return true;
  });
  invalidateClient(clientId);
  if (!written) return { ok: failure === undefined };
  if (failure !== undefined) await note("warn", "models.account_key_toggle_failed", clientId, { action, code: failure });
  return { ok: failure === undefined };
}

// ---------------------------------------------------------------- clientAccount

/** What the admin sees of a client's OpenRouter account. Never the key, in clear or encrypted. */
export interface ClientAccount {
  /** `instance`: the client has no account and uses the instance key. */
  source: "managed" | "manual" | "instance";
  status: "pending" | "ready" | "failed" | "disabled" | null;
  workspaceId: string | null;
  workspaceSlug: string | null;
  /** The obfuscated label OpenRouter gives the key. */
  keyLabel: string | null;
  lastErrorCode: string | null;
  updatedAt: Date | null;
  /** Whether `OPENROUTER_MANAGEMENT_KEY` is set, that is, whether the app can create accounts. */
  managementAvailable: boolean;
}

export async function clientAccount(scope: Scope, clientId: string): Promise<ClientAccount> {
  assertAdmin(scope);
  const id = parseInput(idSchema, clientId);
  const [row] = await getDb()
    .select({
      source: mdlClientAccounts.source,
      status: mdlClientAccounts.status,
      workspaceId: mdlClientAccounts.workspaceId,
      workspaceSlug: mdlClientAccounts.workspaceSlug,
      keyLabel: mdlClientAccounts.keyLabel,
      lastErrorCode: mdlClientAccounts.lastErrorCode,
      updatedAt: mdlClientAccounts.updatedAt,
    })
    .from(mdlClientAccounts)
    .where(eq(mdlClientAccounts.clientId, id));
  const managementAvailable = Boolean(getEnv().OPENROUTER_MANAGEMENT_KEY);
  return row
    ? { ...row, managementAvailable }
    : { source: "instance", status: null, workspaceId: null, workspaceSlug: null, keyLabel: null, lastErrorCode: null, updatedAt: null, managementAvailable };
}
