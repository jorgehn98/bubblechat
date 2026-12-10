import { sql } from "drizzle-orm";

import type { Executor } from "@/platform/db";

import { accAccount } from "../schema";

/**
 * Sets the password hash of a user's credential account, creating the account
 * if missing. Better Auth signs in with the "credential" account whose
 * accountId is the user id, and hashes with the same function (better-auth/crypto).
 */
export async function setCredential(tx: Executor, userId: string, hash: string): Promise<void> {
  await tx
    .insert(accAccount)
    .values({ userId, accountId: userId, providerId: "credential", password: hash })
    .onConflictDoUpdate({
      target: [accAccount.providerId, accAccount.accountId],
      set: { password: hash, updatedAt: sql`now()` },
    });
}