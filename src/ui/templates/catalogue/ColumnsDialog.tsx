import { Checkbox } from "../../controls/Checkbox";
import { Input } from "../../controls/Input";
import { Table } from "../../data/Table";
import { Dialog } from "../../feedback/Dialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import type { CatalogueColumn } from "./column";
import styles from "./catalogue.module.css";

export type ColumnsDialogTexts = {
  open: string;
  title: string;
  description: string;
  close: string;
  caption: string;
  headers: { label: string; agentVisible: string; searchable: string; remove: string };
  /** Accessible names per row: "Nombre de {column}", "{column}: visible para el agente"… */
  a11y: { label: string; agentVisible: string; searchable: string; remove: string };
  /** Pill on the reference column. */
  reference: string;
  /** What each option means, and why the reference has none. Shown under the table. */
  help: string[];
  save: string;
  saving: string;
};

export type ColumnsForm = {
  /**
   * Fields: `key` once per column in order, `label.<key>`, and the column
   * keys checked in `agentVisible`, `searchable` and `remove`. The reference
   * column sends only its key and label.
   */
  action: FormAction;
  /** Opens the dialog on load (`?columns`, or the server sent errors back). */
  open?: boolean;
  /** By column key, shown under its label field. */
  errors?: Record<string, string>;
  formError?: string;
};

type ColumnsDialogProps = {
  columns: CatalogueColumn[];
  refKey: string;
  form: ColumnsForm;
  texts: ColumnsDialogTexts;
};

/** "Columnas": label, agent visibility and search per column; the reference cannot be removed. */
export function ColumnsDialog({ columns, refKey, form, texts }: ColumnsDialogProps) {
  const open = form.open === true || form.errors !== undefined || form.formError !== undefined;
  const h = texts.headers;
  const a = texts.a11y;
  const check = (name: "agentVisible" | "searchable" | "remove", label: string) => (column: CatalogueColumn) => {
    const isRef = column.key === refKey;
    if (isRef && name === "remove") return undefined;
    return (
      <Checkbox
        name={name}
        value={column.key}
        // The reference is always visible and searchable: shown checked, not editable.
        defaultChecked={isRef || (name !== "remove" && column[name])}
        disabled={isRef}
        label={<span className="bc-sr-only">{fill(label, { column: column.label })}</span>}
      />
    );
  };

  return (
    <Dialog trigger={{ label: texts.open }} title={texts.title} description={texts.description} closeLabel={texts.close} defaultOpen={open} wide>
      <form action={form.action} className={styles.dialogForm}>
        {form.formError !== undefined && (
          <InlineAlert tone="danger" role="alert">
            {form.formError}
          </InlineAlert>
        )}
        <div className={styles.columnsTable}>
          <Table
            caption={texts.caption}
            captionHidden
            rowKey={(column) => column.key}
            rows={columns}
            columns={[
              {
                // The name field, with the column's key (from the CSV header) under it.
                key: "label",
                header: h.label,
                render: (column) => {
                  const error = form.errors?.[column.key];
                  const errorId = `column-error-${column.key}`;
                  return (
                    <span className={styles.columnLabel}>
                      <input type="hidden" name="key" value={column.key} />
                      <Input
                        name={`label.${column.key}`}
                        defaultValue={column.label}
                        required
                        aria-label={fill(a.label, { column: column.key })}
                        aria-invalid={error === undefined ? undefined : true}
                        aria-describedby={error === undefined ? undefined : errorId}
                      />
                      {error !== undefined && (
                        <span id={errorId} className={styles.inlineError}>
                          {error}
                        </span>
                      )}
                      <span className={styles.columnKey}>
                        <code>{column.key}</code>
                        {column.key === refKey && <StatusPill tone="neutral">{texts.reference}</StatusPill>}
                      </span>
                    </span>
                  );
                },
              },
              { key: "agentVisible", header: h.agentVisible, render: check("agentVisible", a.agentVisible) },
              { key: "searchable", header: h.searchable, render: check("searchable", a.searchable) },
              { key: "remove", header: h.remove, render: check("remove", a.remove) },
            ]}
          />
        </div>
        <ul className={styles.help}>
          {texts.help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className={styles.formActions}>
          <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}