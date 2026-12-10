import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";

import { record } from "@/platform/audit";
import { getDb, isUniqueViolation } from "@/platform/db";
import { ConflictError, NotFoundError } from "@/platform/domain";

import { setCredential } from "./internal/credentials";
import { generateTemporaryPassword } from "./internal/passwords";
import { accSession, accUser } from "./schema";

const SYSTEM = { type: "system", id: "access" } as const;

async function findAdmin(): Promise<{ id: string } | undefined> {
  const [admin] = await getDb().select({ id: accUser.id }).from(accUser).where(eq(accUser.role, "admin"));
  return admin;
}

/**
 * Creates the single admin from ADMIN_EMAIL and ADMIN_PASSWORD on start. Once
 * an admin exists it does nothing, even if the email changed: recovery is
 * reset-admin. Throws ConflictError("admin_email_taken") when a client user
 * already has that email. Safe when several processes start at once.
 */
export async function bootstrapAdmin(email: string, password: string): Promise<void> {
  if (await findAdmin()) return;
  const address = z.email().parse(email.trim().toLowerCase());
  const hash = await hashPassword(password);
  try {
    await getDb().transaction(async (tx) => {
      const [admin] = await tx
        .insert(accUser)
        // ADMIN_PASSWORD sits in the environment for good: it only works until the first change.
        .values({ name: "Admin", email: address, emailVerified: true, role: "admin", mustChangePassword: true })
        .returning({ id: accUser.id });
      if (!admin) throw new Error("insert returned no row");
      await setCredential(tx, admin.id, hash);
      await record(SYSTEM, { type: "user", id: admin.id }, { action: "access.admin_create" }, tx);
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Another process created the admin first, or the email belongs to a client user.
    if (await findAdmin()) return;
    throw new ConflictError("admin_email_taken");
  }
}

/**
 * Sets a new temporary password on the admin, which must change it on the
 * next sign-in, and ends all of the admin's sessions. Returns the password,
 * for the CLI to print once. NotFoundError when there is no admin yet (the
 * server creates it on start).
 */
export async function resetAdmin(): Promise<string> {
  const password = generateTemporaryPassword();
  const hash = await hashPassword(password);
  await getDb().transaction(async (tx) => {
    const [admin] = await tx.select({ id: accUser.id }).from(accUser).where(eq(accUser.role, "admin")).for("update");
    if (!admin) throw new NotFoundError();
    await setCredential(tx, admin.id, hash);
    await tx.update(accUser).set({ mustChangePassword: true, updatedAt: new Date() }).where(eq(accUser.id, admin.id));
    await tx.delete(accSession).where(eq(accSession.userId, admin.id));
    await record(SYSTEM, { type: "user", id: admin.id }, { action: "access.admin_reset", fields: ["password"] }, tx);
  });
  return password;
}