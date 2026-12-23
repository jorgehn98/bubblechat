"use server";

import { redirect } from "next/navigation";

import { safeNextPath } from "@/app/_security/paths";
import { getLocale } from "@/app/_chrome/chrome";
import { deleteRow, getCatalogue, setAgentEnabled, updateColumns, upsertRow, type CatalogueColumn, type ColumnRole } from "@/cores/catalogue";
import { dictionary, type Messages } from "@/platform/i18n";

import { requireAdmin, requireScope } from "../../_auth/access";
import { errorText } from "../../_errors";
import { columnsInput, describeKeyedErrors, problemOf, rowValues } from "./_form";
import { CATALOGUE_PATH, withNotice } from "./_query";

/** After a failed row save: what was typed, and where to fix it. */
export type RowFormState = {
  values?: Record<string, string>;
  /** By column key. */
  errors?: Record<string, string>;
  formError?: string;
};

/** After a failed columns save: what was submitted, and where to fix it. */
export type ColumnsFormState = {
  columns?: CatalogueColumn[];
  /** The column key each role selector posted ("" for none): a column chosen for two roles cannot be told by `columns`. */
  roles?: Record<ColumnRole, string>;
  /** By column key. */
  errors?: Record<string, string>;
  formError?: string;
  /** Counts the failed attempts: a new value reopens the dialog. */
  openKey?: number;
};

/**
 * Where a command goes back to. It is bound by the page from its own validated query and travels
 * encrypted, but only a path on this origin is ever followed.
 */
function backTo(back: unknown): string {
  const path = typeof back === "string" ? safeNextPath(back) : null;
  return path?.startsWith(CATALOGUE_PATH) ? path : CATALOGUE_PATH;
}

/**
 * Creates or saves a row. `botId`, `rowId` (absent for a new row) and `back` are bound by the page:
 * the editor posts the cell values and the hash of the ones it was opened with, so that a save over a row
 * that changed meanwhile is refused (CAT-D5). The scope is the session's.
 */
export async function saveRowAction(
  botId: unknown,
  rowId: unknown,
  back: unknown,
  _previous: RowFormState,
  formData: FormData,
): Promise<RowFormState> {
  const { scope } = await requireScope();
  const m = dictionary(await getLocale());
  const values = rowValues(formData);
  try {
    // A form that does not say what it was opened with (a page from before the field existed) saves unchecked.
    const opened = formData.get("contentHash");
    await upsertRow(scope, { botId: String(botId), rowId: typeof rowId === "string" ? rowId : undefined, expectedHash: typeof opened === "string" ? opened : undefined, values });
  } catch (error) {
    const described = describeKeyedErrors(m, error, new Set(Object.keys(values)));
    if (described === null) throw error;
    const hasFieldErrors = Object.keys(described.fields).length > 0;
    return { values, errors: described.fields, formError: described.form ?? (hasFieldErrors ? m.catalogue.formError : undefined) };
  }
  redirect(withNotice(backTo(back), { done: "row_saved" }));
}

export async function deleteRowAction(botId: unknown, rowId: unknown, back: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  try {
    await deleteRow(scope, { botId: String(botId), rowId: String(rowId) });
  } catch (error) {
    const problem = problemOf(error);
    if (problem === null) throw error;
    redirect(withNotice(backTo(back), { problem }));
  }
  redirect(withNotice(backTo(back), { done: "row_deleted" }));
}

/** Saves the labels and flags of the columns, and removes the ticked ones when the box confirms it. */
export async function saveColumnsAction(botId: unknown, back: unknown, previous: ColumnsFormState, formData: FormData): Promise<ColumnsFormState> {
  const { scope } = await requireScope();
  const m: Messages = dictionary(await getLocale());
  const id = String(botId);
  const openKey = (previous.openKey ?? 0) + 1;
  const catalogue = await getCatalogue(scope, id);
  if (catalogue === null) return { openKey, formError: errorText(m, "not_found") };

  const { twoRoles, roles, ...input } = columnsInput(formData, catalogue.refKey);
  // As the dialog takes them back: a column without a role has none, rather than null.
  const submitted = () => input.columns.map(({ role, ...column }) => (role === null ? column : { ...column, role }));
  if (twoRoles.length > 0) {
    // Under the column's name, where the focus goes: the selectors say which roles it was chosen for.
    const errors = Object.fromEntries(twoRoles.map((key) => [key, m.catalogue.texts.columns.roles.duplicate]));
    return { columns: submitted(), roles, errors, formError: m.catalogue.formError, openKey };
  }
  try {
    await updateColumns(scope, { botId: id, ...input });
  } catch (error) {
    // `label.<key>` is a field of its column; `remove` (confirm_required, ref_column) and conflicts are the dialog's.
    const described = describeKeyedErrors(m, error, new Set(input.columns.map((c) => c.key)), "label.");
    if (described === null) throw error;
    const hasFieldErrors = Object.keys(described.fields).length > 0;
    return {
      columns: submitted(),
      roles,
      errors: described.fields,
      formError: described.form ?? (hasFieldErrors ? m.catalogue.formError : undefined),
      openKey,
    };
  }
  redirect(withNotice(backTo(back), { done: "columns_saved" }));
}

/** The admin's "Usar en el agente" switch. */
export async function setAgentAction(botId: unknown, back: unknown, formData: FormData): Promise<void> {
  const { scope } = await requireAdmin();
  // The switch posts "on" only while it is on.
  const enabled = formData.get("agentEnabled") === "on";
  try {
    await setAgentEnabled(scope, String(botId), enabled);
  } catch (error) {
    const problem = problemOf(error);
    if (problem === null) throw error;
    redirect(withNotice(backTo(back), { problem }));
  }
  redirect(withNotice(backTo(back), { done: enabled ? "agent_on" : "agent_off" }));
}
