import { timingSafeEqual } from "node:crypto";

import { and, eq, isNotNull, ne } from "drizzle-orm";

import { getEnv } from "@/platform/config/env";
import { decrypt, DecryptError } from "@/platform/crypto";
import { getDb, type Executor } from "@/platform/db";

import { mdlClientAccounts, type KEY_MODES } from "../schema";
import { MissingApiKeyError } from "./errors";

export const DEFAULT_BASE_URL = "https://openrouter.ai/api/v1";

/** Where and with which key the core reaches OpenRouter. Tests point it at a local fake server. */
export interface Transport {
  apiKey: string | undefined;
  baseURL: string;
  /** Whose key it is, as `mdl_calls.key_mode` records it. */
  keyMode: (typeof KEY_MODES)[number];
}

/** The AAD that ties a stored key to its client, so a ciphertext copied to another row does not decrypt. */
export const keyAad = (clientId: string): string => `mdl_client_accounts:${clientId}:key`;

export const baseUrl = (): string => getEnv().OPENROUTER_BASE_URL ?? DEFAULT_BASE_URL;

function instanceTransport(): Transport {
  const apiKey = getEnv().OPENROUTER_API_KEY;
  if (!apiKey) throw new MissingApiKeyError();
  return { apiKey, baseURL: baseUrl(), keyMode: "instance" };
}

/** The client's stored key in clear. Whatever its status: decrypting is a lookup, not a model call. */
async function clientTransport(keyEnc: string | null, clientId: string): Promise<Transport> {
  if (keyEnc === null) throw new MissingApiKeyError();
  try {
    return { apiKey: decrypt(keyEnc, keyAad(clientId)), baseURL: baseUrl(), keyMode: "client" };
  } catch (error) {
    if (!(error instanceof DecryptError)) throw error;
    // The secret key of the instance changed, or the row was tampered with: the call cannot be made.
    console.error(`The OpenRouter key of client ${clientId} cannot be decrypted`);
    throw new MissingApiKeyError();
  }
}

/**
 * The key a call of this client uses (MDL-D14). A client without an account row uses the instance key;
 * one with a ready account, its own key, decrypted on every call; one whose account is not ready gets
 * `MissingApiKeyError`, never the instance key, so costs are not mixed. No key at all is the same error.
 */
export async function transportFor(clientId: string, db: Executor = getDb()): Promise<Transport> {
  const [account] = await db
    .select({ status: mdlClientAccounts.status, keyEnc: mdlClientAccounts.keyEnc })
    .from(mdlClientAccounts)
    .where(eq(mdlClientAccounts.clientId, clientId));
  if (!account) return instanceTransport();
  if (account.status !== "ready") throw new MissingApiKeyError();
  return clientTransport(account.keyEnc, clientId);
}

/**
 * The key to look up a call that was made in `keyMode` (the settle job). The row's mode decides, not the
 * account's current state: a client key still reads its own generations after the account was disabled.
 */
export async function transportForMode(keyMode: Transport["keyMode"], clientId: string, db: Executor = getDb()): Promise<Transport> {
  if (keyMode === "instance") return instanceTransport();
  const [account] = await db
    .select({ keyEnc: mdlClientAccounts.keyEnc })
    .from(mdlClientAccounts)
    .where(eq(mdlClientAccounts.clientId, clientId));
  return clientTransport(account?.keyEnc ?? null, clientId);
}

const sameKey = (one: string, other: string): boolean => {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Whether the key is the instance's or another client's. Reconciliation takes a pasted key's whole spend as the
 * client's (MDL-D19), so a shared one would bill each with the others'. There are few accounts: each stored key is
 * decrypted and compared; one that does not decrypt takes no part.
 */
export async function keyInUse(db: Executor, clientId: string, key: string): Promise<boolean> {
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
