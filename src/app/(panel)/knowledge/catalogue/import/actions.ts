"use server";

import { redirect } from "next/navigation";

import { applyImport, getImport, reviewImport } from "@/cores/catalogue";
import { ConflictError } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { importOptions, problemOf } from "../_form";
import { importHref, withNotice } from "../_query";

/**
 * The refusals that only mean the preview is not what the catalogue is any more (or is already
 * applied): the page of the same import already shows what to do (retry, upload again, or the
 * result), so these go back to it quietly.
 */
const STALE = new Set(["stale_import", "import_expired", "import_applied", "options_changed"]);

/** Back to the import page, with the reason when the command was refused for another cause. */
function backTo(botId: string, importId: string, error: unknown): never {
  const stale = error instanceof ConflictError && STALE.has(error.code);
  const problem = stale ? null : problemOf(error);
  if (!stale && problem === null) throw error;
  const href = importHref({ bot: botId, importId });
  redirect(problem === null ? href : withNotice(href, { problem }));
}

/** Recomputes the preview with the options of its own form. `botId` and `importId` come bound by the page. */
export async function reviewImportAction(botId: unknown, importId: unknown, formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const bot = String(botId);
  let id = String(importId);
  try {
    ({ importId: id } = await reviewImport(scope, { botId: bot, importId: id, options: importOptions(formData) }));
  } catch (error) {
    backTo(bot, id, error);
  }
  redirect(importHref({ bot, importId: id }));
}

/** "Volver a previsualizar": recomputes a preview the catalogue moved away from, with the options it already had. */
export async function retryImportAction(botId: unknown, importId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const bot = String(botId);
  let id = String(importId);
  try {
    const current = await getImport(scope, { botId: bot, importId: id });
    // Gone or replaced: the page says so.
    if (current !== null) ({ importId: id } = await reviewImport(scope, { botId: bot, importId: id, options: current.options }));
  } catch (error) {
    backTo(bot, id, error);
  }
  redirect(importHref({ bot, importId: id }));
}

/**
 * Applies what the preview showed: the options it was computed with (hidden fields) and, above
 * 30 % of deletions, the confirmation. The core refuses when either differs from what it prepared.
 */
export async function applyImportAction(botId: unknown, importId: unknown, formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const bot = String(botId);
  const id = String(importId);
  try {
    await applyImport(scope, { botId: bot, importId: id, options: importOptions(formData), confirmLargeDelete: formData.get("confirmDelete") === "on" });
  } catch (error) {
    backTo(bot, id, error);
  }
  // The page of the import now shows its result.
  redirect(importHref({ bot, importId: id }));
}
