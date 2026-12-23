"use client";

import { ResultFocus } from "@/ui/a11y/ResultFocus";
import { CatalogueTemplate, type CatalogueColumn, type CatalogueTemplateProps } from "@/ui/templates/catalogue/CatalogueTemplate";
import type { FormAction } from "@/ui/templates/form-action";
import { useFormAction } from "@/ui/templates/use-form-action";

import type { ColumnsFormState, RowFormState } from "./actions";

type CatalogueScreenProps = Omit<CatalogueTemplateProps, "columnsForm" | "editor"> & {
  /** `?columns`: the columns dialog opens on load. */
  openColumns: boolean;
  saveColumns: (previous: ColumnsFormState, formData: FormData) => Promise<ColumnsFormState>;
  saveRow: (previous: RowFormState, formData: FormData) => Promise<RowFormState>;
  /** The open editor (`?row=`), without its action: that comes from `saveRow`. */
  editor?: { rowId?: string; contentHash?: string; values: Record<string, string>; deleteAction?: FormAction; cancelHref: string };
};

/**
 * The catalogue with its two forms that can be refused: the row editor and the columns dialog.
 * React resets a form after its action, so a refused save hands back what was submitted and the
 * template shows it with its errors. The page remounts this screen (a `key`) on every navigation and
 * every change of the catalogue, which drops the last result.
 */
export function CatalogueScreen({ openColumns, saveColumns, saveRow, editor, columns, notice, ...template }: CatalogueScreenProps) {
  const [row, saveRowForm] = useFormAction(saveRow, {});
  const [cols, saveColumnsForm] = useFormAction(saveColumns, {});
  // A refused save is the news, not the notice of the last page.
  const refused = row.errors !== undefined || row.formError !== undefined || cols.openKey !== undefined;
  const shown: CatalogueColumn[] = cols.columns ?? columns;

  return (
    <ResultFocus result={row}>
      <CatalogueTemplate
        {...template}
        columns={shown}
        notice={refused ? undefined : notice}
        columnsForm={{
          action: saveColumnsForm,
          // A new key reopens the dialog after each refusal; "url" opens it on load.
          openKey: cols.openKey ?? (openColumns ? "url" : undefined),
          errors: cols.errors,
          formError: cols.formError,
          roles: cols.roles,
        }}
        editor={editor && { ...editor, values: row.values ?? editor.values, action: saveRowForm, errors: row.errors, formError: row.formError }}
      />
    </ResultFocus>
  );
}
