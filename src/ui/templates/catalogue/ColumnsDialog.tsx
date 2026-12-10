"use client";

import { useId, useState } from "react";

import { useResultFocus } from "../../a11y/ResultFocus";
import { Checkbox } from "../../controls/Checkbox";
import { Input } from "../../controls/Input";
import { cx } from "../../cx";
import { Table } from "../../data/Table";
import { Dialog } from "../../feedback/Dialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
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
  /** Shown while a "Quitar" is checked: the values go in every row. */
  removeWarning: string;
  /** The required checkbox under that warning. */
  confirmRemove: string;
  save: string;
  saving: string;
};

export type ColumnsForm = {
  /**
   * Fields: `key` once per column in order, `label.<key>`, the column keys
   * checked in `agentVisible`, `searchable` and `remove`, and
   * `confirmRemove=on` when any is removed. The reference column sends only
   * its key and label. The checkbox is required only in the browser: the
   * server must also refuse a removal without `confirmRemove`.
   */
  action: FormAction;
  /** A new value opens the dialog (Dialog's `openKey`): `?columns`, or a token of each failed result. */
  openKey?: string | number;
  /** By column key, shown under its label field. */
  errors?: Record<string, string>;
  formError?: string;
};

type ColumnsDialogProps = {
  /**
   * After a failed save, pass the submitted labels and flags back here: React
   * resets the form after its action, so the fields show these values. The
   * "Quitar" ticks are not kept: the user ticks them again.
   */
  columns: CatalogueColumn[];
  refKey: string;
  form: ColumnsForm;
  texts: ColumnsDialogTexts;
};

/** "Columnas": label, agent visibility and search per column; the reference cannot be removed. */
export function ColumnsDialog({ columns, refKey, form, texts }: ColumnsDialogProps) {
  const errorIdBase = useId();
  // Whether any "Quitar" is checked: removing is destructive and asks for one more tick.
  const [removing, setRemoving] = useState(false);
  // Each refusal reopens the dialog (a new `openKey`): the focus then goes to the first field it marks. Runs after
  // the Dialog's own effect, so the sheet is already open.
  const formRef = useResultFocus<HTMLFormElement>(form.openKey);
  const h = texts.headers;
  const a = texts.a11y;
  const check = (name: "agentVisible" | "searchable" | "remove", label: string, short: string) => (column: CatalogueColumn) => {
    const isRef = column.key === refKey;
    if (isRef && name === "remove") return undefined;
    return (
      <Checkbox
        name={name}
        value={column.key}
        // The reference is always visible and searchable: shown checked, not editable.
        defaultChecked={isRef || (name !== "remove" && column[name])}
        disabled={isRef}
        label={
          <>
            <span className="bc-sr-only">{fill(label, { column: column.label })}</span>
            {/* On phones the table is a block per column and the header is gone: the option says its own name. */}
            <span aria-hidden="true" className={styles.optionName}>
              {short}
            </span>
          </>
        }
      />
    );
  };

  return (
    <Dialog trigger={{ label: texts.open }} title={texts.title} description={texts.description} closeLabel={texts.close} openKey={form.openKey} wide>
      <form
        ref={formRef}
        action={form.action}
        className={styles.dialogForm}
        onChange={(e) => setRemoving(new FormData(e.currentTarget).has("remove"))}
        // React resets the form after its action: no "Quitar" is checked any more.
        onReset={() => setRemoving(false)}
      >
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
                phone: "title",
                render: (column) => {
                  const error = form.errors?.[column.key];
                  // By position: a key comes from a CSV header and is not a safe id.
                  const errorId = `${errorIdBase}-${columns.indexOf(column)}`;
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
              { key: "agentVisible", header: h.agentVisible, render: check("agentVisible", a.agentVisible, h.agentVisible) },
              { key: "searchable", header: h.searchable, render: check("searchable", a.searchable, h.searchable) },
              { key: "remove", header: h.remove, render: check("remove", a.remove, h.remove) },
            ]}
          />
        </div>
        <ul className={styles.help}>
          {texts.help.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <StatusSlot tone="warn">{removing && texts.removeWarning}</StatusSlot>
        {removing && <Checkbox name="confirmRemove" required label={texts.confirmRemove} />}
        <div className={cx(styles.formActions, styles.stickyActions)}>
          <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
        </div>
      </form>
    </Dialog>
  );
}
