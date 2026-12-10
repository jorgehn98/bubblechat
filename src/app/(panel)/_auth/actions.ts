"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signOut } from "@/cores/access";

/**
 * Sign out from the shell or the password change. No requireScope: whoever holds a
 * session may end it, also while denied or before changing a temporary password.
 */
export async function signOutAction(): Promise<void> {
  await signOut(await headers());
  redirect("/login");
}