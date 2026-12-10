"use server";

import { refresh } from "next/cache";

import { getLocale } from "@/app/_chrome/chrome";
import { createMcpToken, revokeMcpToken } from "@/cores/access";
import { ConflictError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type { McpAccessTemplateProps } from "@/ui/templates/settings/McpAccessTemplate";

import { requireAdmin } from "../../_auth/access";
import { describeError, describePathErrors } from "../../_errors";

export type McpAccessState = Pick<McpAccessTemplateProps, "created" | "createForm" | "notice">;

/**
 * Creates a token. The returned `created` is the only place the token goes: no URL, redirect, cookie,
 * log or rendered page ever carries it. The core validates and audits.
 */
export async function createMcpTokenAction(formData: FormData): Promise<McpAccessState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  const values = {
    name: String(formData.get("name") ?? ""),
    personalData: formData.get("personalData") === "on",
    expiresInDays: String(formData.get("expiresInDays") ?? ""),
  };
  let token: string;
  try {
    ({ token } = await createMcpToken(scope, {
      name: values.name,
      personalData: values.personalData,
      expiresInDays: values.expiresInDays === "" ? undefined : Number(values.expiresInDays),
    }));
  } catch (error) {
    const described = describePathErrors(m, error, (path) =>
      path === "name" ? { key: "name", wording: "mcpTokenName" } : path === "expiresInDays" ? { key: "expiresInDays" } : undefined,
    );
    if (described === null) throw error;
    // At the limit the page that sent this is stale (another tab filled it): read the tokens again.
    if (error instanceof ConflictError) refresh();
    return { createForm: { values, errors: { ...described.fields, form: described.form } } };
  }
  refresh();
  return { created: { name: values.name.trim(), token, personalData: values.personalData } };
}

export async function revokeMcpTokenAction(tokenId: string): Promise<McpAccessState> {
  const { scope } = await requireAdmin();
  const m = dictionary(await getLocale());
  let notice: NonNullable<McpAccessState["notice"]> = { tone: "success", text: m.mcpAccess.revoked };
  try {
    await revokeMcpToken(scope, tokenId);
  } catch (error) {
    const described = describeError(m, error);
    if (described === null) throw error;
    notice = { tone: "danger", text: described.form ?? m.errors.generic };
  }
  refresh();
  return { notice };
}
