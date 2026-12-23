"use client";

import { useEffect, useRef } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Textarea } from "../../controls/Textarea";
import { Card } from "../../data/Card";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { StatusSlot } from "../../feedback/StatusSlot";
import { cx } from "../../cx";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import type { CatalogueColumn } from "./column";
import { encodeKey } from "./column-field";
import styles from "./catalogue.module.css";

/** A reference up to 200 characters, a cell up to 5,000. */
const REF_MAX = 200;
const CELL_MAX = 5000;
/** Longer values get a text area, and so does any with a line break: a one-line input drops it, and the save with it. */
const LONG = 80;

export type RowEditorTexts = {
  newTitle: string;
  /** "Editar {ref}". */
  editTitle: string;
  refHelp: string;
  save: string;
  saving: string;
  cancel: string;
  delete: string;
  /** "¿Borrar {ref}?" */
  deleteTitle: string;
  deleteDescription: string;
  deleteConfirm: string;
};

export type RowEditorProps = {
  columns: CatalogueColumn[];
  refKey: string;
  /** Absent for a new row; sent as `rowId`. */
  rowId?: string;
  /** Hash of the stored values the editor was opened with, sent as `contentHash` so a save over a row that changed is refused. */
  contentHash?: string;
  /** Current values by column key (what the user typed when the server sends errors back). */
  values: Record<string, string>;
  /** Fields: `rowId` and `contentHash` when editing, and `col.<key>` per column, the key as `encodeKey` writes it. */
  action: FormAction;
  /** Only for an existing row, bound to it by the caller. */
  deleteAction?: FormAction;
  /** By column key. */
  errors?: Record<string, string>;
  formError?: string;
  /** Back to the table without saving. */
  cancelHref: string;
  texts: RowEditorTexts;
};

/** One field per column, the reference first and required; deleting asks first. */
export function RowEditor({ columns, refKey, rowId, contentHash, values, action, deleteAction, errors, formError, cancelHref, texts }: RowEditorProps) {
  const ref = values[refKey] ?? "";
  const editing = rowId !== undefined;
  // "Añadir fila" and "Editar" are links: without this the focus stays nowhere once the editor opens.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea')?.focus(), []);
  return (
    <Card
      title={editing ? fill(texts.editTitle, { ref }) : texts.newTitle}
      footer={
        editing && deleteAction ? (
          <ConfirmDialog
            trigger={{ label: texts.delete, variant: "danger", size: "sm" }}
            title={fill(texts.deleteTitle, { ref })}
            description={texts.deleteDescription}
            confirmLabel={texts.deleteConfirm}
            cancelLabel={texts.cancel}
            destructive
            action={deleteAction}
          />
        ) : undefined
      }
    >
      <form ref={form} action={action} noValidate className={styles.editor}>
        {editing && <input type="hidden" name="rowId" value={rowId} />}
        {contentHash !== undefined && <input type="hidden" name="contentHash" value={contentHash} />}
        <StatusSlot tone="danger" className={styles.wideField}>
          {formError}
        </StatusSlot>
        {columns.map((column) => {
          const isRef = column.key === refKey;
          const value = values[column.key] ?? "";
          const long = /[\r\n]/.test(value) || (!isRef && value.length > LONG);
          const field = {
            name: `col.${encodeKey(column.key)}`,
            defaultValue: value,
            required: isRef,
            maxLength: isRef ? REF_MAX : CELL_MAX,
            className: cx(isRef && styles.refInput),
          };
          return (
            <Field
              key={column.key}
              label={column.label}
              help={isRef ? texts.refHelp : undefined}
              error={errors?.[column.key]}
              className={cx((isRef || long) && styles.wideField)}
            >
              {(p) => (long ? <Textarea {...p} {...field} rows={3} /> : <Input {...p} {...field} />)}
            </Field>
          );
        })}
        <div className={cx(styles.formActions, styles.wideField)}>
          <Button href={cancelHref}>{texts.cancel}</Button>
          <SubmitButton pendingLabel={texts.saving}>{texts.save}</SubmitButton>
        </div>
      </form>
    </Card>
  );
}