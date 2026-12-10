"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { safeNextPath } from "@/app/_security/paths";
import { signIn } from "@/cores/access";

export type LoginState = { failure?: "invalid" | "rate_limited"; email?: string };

/**
 * Signs in through access.signIn (rate-limited per address) and goes to `next`, the
 * validated path bound by the page; it is checked again because a bound argument
 * travels through the client.
 */
export async function signInAction(next: unknown, _previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const result = await signIn(await headers(), { email, password });
  if (result.status !== "ok") return { failure: result.status, email };
  redirect((typeof next === "string" ? safeNextPath(next) : null) ?? "/");
}