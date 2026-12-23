"use client";

import { useId, useState } from "react";

import { useResultFocus } from "../../a11y/ResultFocus";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Textarea } from "../../controls/Textarea";
import { cx } from "../../cx";
import { Table } from "../../data/Table";
import { Dialog } from "../../feedback/Dialog";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { StatusSlot } from "../../feedback/StatusSlot";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import type { CatalogueColumn, ColumnRole } from "./column";
import { encodeKey } from "./column-field";
import styles from "./catalogue.module.css";

export type ColumnsDialogTexts = {
  open: string;
  title: string;
  description: string;
  close: string;
  caption: string;
  headers: { label: string; agentVisible: string; searchable: string; inList: string; remove: string };
  /** Accessible names per row: "Nombre de {column}", "{column}: visible para el agente"… */
  a11y: { label: string; agentVisible: string; searchable: string; inList: string; remove: string };
  /** The selects under the table: which column holds the name, the price and the category, or none. */
  /** `duplicate` is the error under a column chosen for two roles; `hidden` names a chosen one the agent does not see. */
  roles: { legend: string; none: string; duplicate: string; hidden: string } & Record<ColumnRole, string>;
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
   * checked in `agentVisible`, `searchable`, `inList` and `remove`, the key
   * chosen in `role.name`, `role.price` and `role.category` (empty for none),
   * and `confirmRemove=on` when any is removed. The reference column sends only
   * its key and label. Every key goes as `encodeKey` writes it. The checkbox is
   * required only in the browser: the server must also refuse a removal without
   * `confirmRemove`.
   */
  action: FormAction;
  /** A new value opens the dialog (Dialog's `openKey`): `?columns`, or a token of each failed result. */
  openKey?: string | number;
  /** By column key, shown under its label field. */
  errors?: Record<string, string>;
  formError?: string;
  /**
   * After a failed save, the column key each role selector posted ("" for none). The columns hold one role each, so
   * a column chosen for two roles, which is the refusal, could not be shown back from them.
   */
  roles?: Partial<Record<ColumnRole, string>>;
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

const ROLES: ColumnRole[] = ["name", "price", "category"];

/** "Columnas": label, agent visibility, search and listing per column, the role columns; the reference cannot be removed. */
export function ColumnsDialog({ columns, refKey, form, texts }: ColumnsDialogProps) {
  const errorIdBase = useId();
  // Whether any "Quitar" is checked: removing is destructive and asks for one more tick.
  const [removing, setRemoving] = useState(false);
  // Each refusal reopens the dialog (a new `openKey`): the focus then goes to the first field it marks. Runs after
  // the Dialog's own effect, so the sheet is already open.
  const formRef = useResultFocus<HTMLFormElement>(form.openKey);
  const h = texts.headers;
  const a = texts.a11y;
  const check = (name: "agentVisible" | "searchable" | "inList" | "remove", label: string, short: string) => (column: CatalogueColumn) => {
    const isRef = column.key === refKey;
    if (isRef && name === "remove") return undefined;
    return (
      <Checkbox
        name={name}
        value={encodeKey(column.key)}
        // The reference is always visible, searchable and listed: shown checked, not editable.
        defaultChecked={isRef || (name !== "remove" && column[name] === true)}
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
                  const field = {
                    name: `label.${encodeKey(column.key)}`,
                    defaultValue: column.label,
                    required: true,
                    "aria-label": fill(a.label, { column: column.key }),
                    "aria-invalid": error === undefined ? undefined : true,
                    "aria-describedby": error === undefined ? undefined : errorId,
                  };
                  return (
                    <span className={styles.columnLabel}>
                      <input type="hidden" name="key" value={encodeKey(column.key)} />
                      {/* An imported label is the header, line breaks included: a one-line input would drop them. */}
                      {/[\r\n]/.test(column.label) ? <Textarea {...field} rows={2} /> : <Input {...field} />}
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
              { key: "inList", header: h.inList, render: check("inList", a.inList, h.inList) },
              { key: "remove", header: h.remove, render: check("remove", a.remove, h.remove) },
            ]}
          />
        </div>
        <fieldset className={styles.roles}>
          <legend className={styles.groupLabel}>{texts.roles.legend}</legend>
          {ROLES.map((role) => {
            const chosen = form.roles?.[role] ?? columns.find((column) => column.role === role)?.key ?? "";
            return (
              <Field key={role} label={texts.roles[role]}>
                {(p) => (
                  // React applies a select's defaultValue only when it mounts, and the reset after the action goes back to
                  // that one: keyed by it, the select mounts again with what was submitted (checkboxes follow defaultChecked).
                  <Select {...p} key={chosen} name={`role.${role}`} defaultValue={encodeKey(chosen)}>
                    <option value="">{texts.roles.none}</option>
                    {/* A role only counts on a column the agent sees (CAT-D13), so a hidden one is not offered, unless it
                        already has the role: without its option the select would post none, and saving would take it away. */}
                    {columns
                      .filter((column) => column.key !== refKey && (column.agentVisible || column.key === chosen))
                      .map((column) => (
                        <option key={column.key} value={encodeKey(column.key)}>
                          {column.agentVisible ? column.label : fill(texts.roles.hidden, { column: column.label })}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
            );
          })}
        </fieldset>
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
