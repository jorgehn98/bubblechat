"use client";

import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import styles from "./catalogue.module.css";

export type ImportOptionsTexts = {
  title: string;
  /** Says that changing an option recomputes the counts. */
  meta: string;
  refColumn: string;
  refColumnHelp: string;
  /** The empty option when the reference column is not in the file. */
  refColumnChoose: string;
  newColumns: string;
  newColumnsHelp: string;
  missingColumns: string;
  missingColumnsHelp: string;
  none: string;
  removeMissing: string;
  removeMissingHelp: string;
  deleteAbsent: string;
  deleteAbsentHelp: string;
  update: string;
};

type ImportOptionsProps = {
  importId: string;
  fileColumns: string[];
  refColumn: string;
  newColumns: string[];
  missingColumns: string[];
  deleteAbsent: boolean;
  removeMissingColumns: boolean;
  action: FormAction;
  texts: ImportOptionsTexts;
};

function ColumnList({ columns, none }: { columns: string[]; none: string }) {
  if (columns.length === 0) return <p className={styles.note}>{none}</p>;
  return (
    <ul className={styles.chips}>
      {columns.map((c) => (
        <li key={c}>
          <code>{c}</code>
        </li>
      ))}
    </ul>
  );
}

/**
 * The options the preview was computed with. Any change resubmits at once
 * (the counts above must always match what Aplicar applies); the button is
 * the fallback without script.
 */
export function ImportOptions({
  importId,
  fileColumns,
  refColumn,
  newColumns,
  missingColumns,
  deleteAbsent,
  removeMissingColumns,
  action,
  texts,
}: ImportOptionsProps) {
  // Not in the file: ask for one rather than silently picking the first column.
  const known = fileColumns.includes(refColumn);
  return (
    <form action={action} onChange={(e) => e.currentTarget.requestSubmit()}>
      <Hidden values={{ importId }} />
      <Card
        title={texts.title}
        aside={texts.meta}
        footer={
          <>
            <span />
            <Button type="submit" size="sm" icon="refresh">
              {texts.update}
            </Button>
          </>
        }
      >
        <div className={styles.options}>
          <div className={styles.optionGroup}>
            <Field label={texts.refColumn} help={texts.refColumnHelp}>
              {(p) => (
                <Select {...p} name="refColumn" defaultValue={known ? refColumn : ""} required>
                  {!known && <option value="">{texts.refColumnChoose}</option>}
                  {fileColumns.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Checkbox name="deleteAbsent" defaultChecked={deleteAbsent} label={texts.deleteAbsent} description={texts.deleteAbsentHelp} />
          </div>
          <div className={styles.optionGroup}>
            <div>
              <p className={styles.groupLabel}>{texts.newColumns}</p>
              <p className={styles.note}>{texts.newColumnsHelp}</p>
              <ColumnList columns={newColumns} none={texts.none} />
            </div>
            <div>
              <p className={styles.groupLabel}>{texts.missingColumns}</p>
              <p className={styles.note}>{texts.missingColumnsHelp}</p>
              <ColumnList columns={missingColumns} none={texts.none} />
            </div>
            {missingColumns.length > 0 && (
              <Checkbox
                name="removeMissingColumns"
                defaultChecked={removeMissingColumns}
                label={texts.removeMissing}
                description={texts.removeMissingHelp}
              />
            )}
          </div>
        </div>
      </Card>
    </form>
  );
}