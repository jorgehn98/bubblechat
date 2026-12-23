import { Button } from "../../controls/Button";
import { Checkbox } from "../../controls/Checkbox";
import { Field } from "../../controls/Field";
import { FileInput } from "../../controls/FileInput";
import type { FileInputTexts } from "../../controls/FileInput";
import { Card } from "../../data/Card";
import { Kpi, KpiStrip } from "../../data/KpiStrip";
import { Pagination } from "../../data/Pagination";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { EmptyState } from "../../feedback/EmptyState";
import { Finding } from "../../feedback/Finding";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { Icon } from "../../icons/Icon";
import { BlockHeader } from "../../layout/BlockHeader";
import { Col, Grid } from "../../layout/Grid";
import { LinkTabs } from "../../navigation/LinkTabs";
import { ContentHeader } from "../content/ContentHeader";
import type { ContentHeaderProps } from "../content/ContentHeader";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { Hidden } from "../Hidden";
import { SubmitButton } from "../SubmitButton";
import { encodeKey } from "./column-field";
import { optionsKey } from "./import-options-key";
import { ImportApply, ImportApplyForm, ImportDraft } from "./ImportDraft";
import { ImportOptions } from "./ImportOptions";
import type { ImportOptionsTexts } from "./ImportOptions";
import styles from "./catalogue.module.css";
import { ActionForm } from "../ActionForm";

/** Why a file cannot be read (the catalogue limits and platform/csv). Texts may use `{line}`. */
export type ImportFileError =
  | "too_large"
  | "too_many_columns"
  | "cell_too_long"
  | "bad_encoding"
  | "empty_file"
  /** A header cell is blank, or two headers are the same once trimmed. */
  | "bad_header"
  /** A quoted cell is never closed. */
  | "unterminated_quote"
  /** The catalogue's reference column is not in the file's header. */
  | "missing_ref_column"
  /** Other uploads are being read right now: nothing was read, try again in a moment. */
  | "busy";

/** A line that blocks applying. Texts may use `{ref}` and `{lines}`. */
export type ImportLineError = "duplicate_ref" | "ref_too_long" | "column_count";

/** The lists of lines the preview pages through. */
export type ImportListKind = "inserted" | "updated" | "deleted" | "ignored" | "errors";

export type ImportCount = "inserted" | "updated" | "unchanged" | "deleted" | "ignored";
const COUNTS: ImportCount[] = ["inserted", "updated", "unchanged", "deleted", "ignored"];

export type CatalogueImportTexts = {
  /** `done` is read after a completed step, e.g. "completado". */
  steps: { label: string; file: string; preview: string; result: string; done: string };
  back: string;
  file: {
    title: string;
    label: string;
    /** The file field's button and its line before a file is chosen, in the panel's language. */
    picker: FileInputTexts;
    /** The limits, e.g. "Hasta 20 MB y 60 columnas…". */
    help: string;
    submit: string;
    pending: string;
    errors: Record<ImportFileError, string>;
    howTitle: string;
    how: string[];
  };
  preview: {
    fileTitle: string;
    encoding: string;
    separator: string;
    lines: string;
    columns: string;
    countsTitle: string;
    countsMeta: string;
    counts: Record<ImportCount, string>;
    options: ImportOptionsTexts;
    /** The roles proposed from the headers at the first import, read-only: `none` for a role no column got, `note` points to the columns dialog. */
    roles: { title: string; meta: string; name: string; price: string; category: string; listed: string; none: string; note: string };
    errorsTitle: string;
    errorsMeta: string;
    /** "Línea {line}". */
    line: string;
    /** `duplicate_ref_one` is `duplicate_ref` with a single other line. */
    lineErrors: Record<ImportLineError | "duplicate_ref_one", string>;
    /** "Y {count} líneas más." */
    moreErrors: string;
    review: {
      title: string;
      meta: string;
      tabsLabel: string;
      tabs: Record<ImportListKind, string>;
      columns: { line: string; reference: string; problem: string };
      empty: string;
      /** `status` takes `{from}`, `{to}` and `{total}`. */
      pages: { label: string; first: string; next: string; status: string };
    };
    sampleTitle: string;
    sampleMeta: string;
    missing: string;
    /** "Entiendo que se borrarán {count} filas ({percent} del catálogo)." */
    confirmDelete: string;
    /** "Se borrarán {count} filas, el {percent} del catálogo." */
    largeDelete: string;
    apply: string;
    applying: string;
    /** Why Aplicar is disabled while there are line errors. */
    blocked: string;
    cancel: string;
  };
  result: {
    label: string;
    /** "Los cambios ya están en el catálogo. Se aplicaron en {duration}." */
    text: string;
    countsTitle: string;
    back: string;
  };
  stale: {
    /** The catalogue changed after the preview. */
    changed: { label: string; text: string };
    /** The prepared import expired: back to step 1. */
    expired: { label: string; text: string };
    retry: string;
    retrying: string;
    newFile: string;
  };
};

type FileStep = {
  step: "file";
  error?: { code: ImportFileError; line?: string };
} & (
  | {
      /** Field `file`. Returns the preview, or the page again with `error`. */
      action: FormAction;
      upload?: undefined;
    }
  | {
      /**
       * A plain multipart POST to a route handler, for a file over what a Server Function accepts
       * (Next caps those bodies at 1 MB). Field `file`, plus `hidden` (e.g. the bot). The route
       * answers with a redirect to the preview, or to this page with `error`.
       */
      upload: { url: string; hidden?: Record<string, string> };
      action?: undefined;
    }
);

const ROLES = ["name", "price", "category"] as const;

/** What the first import proposes for each role and for the agent's results; changed afterwards in the columns dialog. */
function ProposedRoles({ roles, texts }: { roles: NonNullable<PreviewStep["roles"]>; texts: CatalogueImportTemplateProps["texts"]["preview"]["roles"] }) {
  return (
    <Card title={texts.title} aside={texts.meta}>
      <div className={styles.optionGroup}>
        <dl className={styles.fileFacts}>
          {ROLES.map((role) => (
            <div key={role}>
              <dt>{texts[role]}</dt>
              <dd>{roles[role] ?? texts.none}</dd>
            </div>
          ))}
          <div>
            <dt>{texts.listed}</dt>
            <dd>{roles.listed.length === 0 ? texts.none : roles.listed.join(", ")}</dd>
          </div>
        </dl>
        <p className={styles.note}>{texts.note}</p>
      </div>
    </Card>
  );
}

type PreviewStep = {
  step: "preview";
  /** The prepared import (`cat_imports`), sent as `importId` by both forms. */
  importId: string;
  file: { name: string; encoding: string; separator: string; lines: string; columns: string };
  /** The file's header, for the reference select. */
  fileColumns: string[];
  refColumn: string;
  /** Preformatted counts. */
  counts: Record<ImportCount, string>;
  /** E.g. under Borradas "1.240 no están en el fichero"; under Ignoradas "Líneas 14 y 208". */
  notes?: Partial<Record<ImportCount, string>>;
  newColumns: string[];
  missingColumns: string[];
  /** The columns proposed for each role and for the agent's results, when this import gives the catalogue its roles (its first one). */
  roles?: { name?: string; price?: string; category?: string; listed: string[] };
  deleteAbsent: boolean;
  removeMissingColumns: boolean;
  /** Recomputes the preview (fields `importId`, `refColumn`, `deleteAbsent`, `removeMissingColumns`). */
  optionsAction: FormAction;
  /** Deletions above 30 % of the rows: Aplicar then needs the `confirmDelete` checkbox. */
  largeDelete?: { count: string; percent: string };
  /** Lines that block applying; the first ones only. */
  errors: Array<{ line: string; code: ImportLineError; ref?: string; lines?: string; oneOtherLine?: boolean }>;
  /** How many more lines have errors, preformatted. */
  moreErrors?: string;
  /** Lines with fewer cells than the header, already worded: a warning that blocks nothing. */
  shortNotice?: string;
  /** Another reason applying is refused (e.g. the catalogue would pass its size limit): shown above the counts, and Aplicar is disabled. */
  blockedNotice?: string;
  /** The lines the import will insert, update, delete or ignore, and the ones that block, a page of one list at a time. */
  lines?: {
    /** One link per list, with its count in the label; the current one is marked. */
    tabs: Array<{ kind: ImportListKind; label: string; href: string; current: boolean }>;
    kind: ImportListKind;
    /** The file's columns, for the lists of lines of the file. */
    columns: string[];
    /** Preformatted. `problem` is the worded error of a line that blocks. */
    rows: Array<{ key: string; line?: string; ref: string; cells: string[]; problem?: string }>;
    /** "21–40 de 1.200", and where the pages before and after start (absent: no such page). */
    pagination: { status: string; first?: string; next?: string };
  };
  /** The first rows of the file. */
  sample: { columns: string[]; rows: string[][] };
  /**
   * Fields `importId`, the options the preview was computed with (`refColumn`,
   * and `deleteAbsent` and `removeMissingColumns` as "on" when set) and, with
   * `largeDelete`, `confirmDelete`. `applyImport` must refuse when the
   * options differ from the prepared import's, or when `confirmDelete` is
   * missing and the deletions pass 30 %: the counts the user saw would not be
   * what is applied.
   */
  applyAction: FormAction;
};

type ResultStep = {
  step: "result";
  counts: Record<ImportCount, string>;
  duration: string;
};

/** `stale_import`: nothing was applied. */
type StaleStep = {
  step: "stale";
  /** `changed`: the catalogue changed after the preview; `expired`: the prepared import is gone. */
  reason: "changed" | "expired";
  /** Recomputes the preview of the same prepared import (bound by the caller); only while it exists. */
  retryAction?: FormAction;
};

export type CatalogueImportTemplateProps = {
  title: string;
  subtitle?: string;
  /** The catalogue page. */
  catalogueHref: string;
  /** The Documentos / Catálogo tabs, as on the catalogue itself. */
  sections?: ContentHeaderProps["sections"];
  /** Step 1, to start over with another file. */
  fileHref: string;
  state: FileStep | PreviewStep | ResultStep | StaleStep;
  /** Result of the last action that was refused (the preview stays as it was). */
  notice?: { tone: "success" | "danger"; text: string };
  texts: CatalogueImportTexts;
};

type StepKey = "file" | "preview" | "result";

function Steps({ current, texts }: { current: StepKey; texts: CatalogueImportTexts["steps"] }) {
  const keys: StepKey[] = ["file", "preview", "result"];
  const at = keys.indexOf(current);
  return (
    <ol className={styles.steps} aria-label={texts.label}>
      {keys.map((key, i) => (
        <li key={key} className={styles.step} aria-current={i === at ? "step" : undefined} data-done={i < at || undefined}>
          <span className={styles.stepMark} aria-hidden="true">
            {i < at ? <Icon name="check" size="sm" /> : i + 1}
          </span>
          {texts[key]}
          {i < at && <span className="bc-sr-only">, {texts.done}</span>}
        </li>
      ))}
    </ol>
  );
}

/** Importar CSV in three steps: file, preview with what will change, result. */
export function CatalogueImportTemplate({ title, subtitle, catalogueHref, sections, fileHref, state, notice, texts }: CatalogueImportTemplateProps) {
  const current: StepKey = state.step === "stale" ? "preview" : state.step;
  return (
    <>
      <ContentHeader back={{ href: catalogueHref, label: texts.back }} title={title} subtitle={subtitle} sections={sections} />
      <Steps current={current} texts={texts.steps} />
      <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
      {state.step === "file" && <FileForm {...state} texts={texts.file} />}
      {state.step === "preview" && (
        <ImportDraft applied={optionsKey(state.refColumn, state.deleteAbsent, state.removeMissingColumns)}>
          <Preview {...state} fileHref={fileHref} texts={texts.preview} />
        </ImportDraft>
      )}
      {state.step === "result" && (
        <>
          <Finding tone="calm" label={texts.result.label}>
            {fill(texts.result.text, { duration: state.duration })}
          </Finding>
          <Counts title={texts.result.countsTitle} counts={state.counts} texts={texts.preview.counts} />
          <div>
            <Button variant="primary" href={catalogueHref} iconEnd="arrow">
              {texts.result.back}
            </Button>
          </div>
        </>
      )}
      {state.step === "stale" && (
        <Finding
          tone="warn"
          label={texts.stale[state.reason].label}
          action={
            <span className={styles.staleActions}>
              {state.retryAction !== undefined && (
                <ActionForm action={state.retryAction}>
                  <SubmitButton pendingLabel={texts.stale.retrying}>{texts.stale.retry}</SubmitButton>
                </ActionForm>
              )}
              {/* Without a retry, starting over is the screen's primary. */}
              <Button variant={state.retryAction === undefined ? "primary" : "ink"} href={fileHref}>
                {texts.stale.newFile}
              </Button>
            </span>
          }
        >
          {texts.stale[state.reason].text}
        </Finding>
      )}
    </>
  );
}

function FileForm({ action, upload, error, texts }: FileStep & { texts: CatalogueImportTexts["file"] }) {
  return (
    <Grid>
      <Col>
        <Card title={texts.title}>
          <form
            // A route handler takes the file as a plain multipart POST; a function action goes through React.
            {...(upload === undefined ? { action } : { action: upload.url, method: "post", encType: "multipart/form-data" })}
            className={styles.fileForm}
          >
            {upload && <Hidden values={upload.hidden} />}
            <Field
              label={texts.label}
              help={texts.help}
              error={error === undefined ? undefined : fill(texts.errors[error.code], { line: error.line ?? "" })}
            >
              {(p) => <FileInput {...p} name="file" accept=".csv,text/csv" required texts={texts.picker} />}
            </Field>
            <div className={styles.formActions}>
              <SubmitButton pendingLabel={texts.pending}>{texts.submit}</SubmitButton>
            </div>
          </form>
        </Card>
      </Col>
      <Col>
        <Card title={texts.howTitle}>
          <ul className={styles.how}>
            {texts.how.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>
      </Col>
    </Grid>
  );
}

function Counts({
  title,
  meta,
  counts,
  notes,
  warn,
  texts,
}: {
  title: string;
  meta?: string;
  counts: Record<ImportCount, string>;
  notes?: Partial<Record<ImportCount, string>>;
  /** The count whose note is a warning. */
  warn?: ImportCount;
  texts: Record<ImportCount, string>;
}) {
  return (
    <section aria-label={title}>
      <BlockHeader title={title} meta={meta} />
      <KpiStrip cols={COUNTS.length}>
        {COUNTS.map((key) => (
          <Kpi key={key} label={texts[key]} value={counts[key]} delta={notes?.[key]} deltaTone={key === warn ? "warn" : "neutral"} />
        ))}
      </KpiStrip>
    </section>
  );
}

function Lines({ lines, texts, missing }: { lines: NonNullable<PreviewStep["lines"]>; texts: CatalogueImportTexts["preview"]["review"]; missing: string }) {
  const { kind, rows } = lines;
  const columns: Array<Column<(typeof rows)[number]>> = [
    { key: "line", header: texts.columns.line, render: (row) => (row.line === undefined ? undefined : <span className={styles.lineNo}>{row.line}</span>) },
    { key: "ref", header: texts.columns.reference, emphasis: true, render: (row) => (row.ref === "" ? undefined : <span className={styles.cell}>{row.ref}</span>) },
  ];
  if (kind === "errors") columns.push({ key: "problem", header: texts.columns.problem, render: (row) => row.problem });
  else if (kind !== "deleted") {
    lines.columns.forEach((header, i) => {
      columns.push({ key: `cell-${i}`, header, render: (row) => (row.cells[i] ? <span className={styles.cell}>{row.cells[i]}</span> : undefined) });
    });
  }
  return (
    <Card
      title={texts.title}
      aside={texts.meta}
      flush
      footer={
        rows.length > 0 ? (
          <Pagination
            label={texts.pages.label}
            status={lines.pagination.status}
            previous={{ label: texts.pages.first, href: lines.pagination.first }}
            next={{ label: texts.pages.next, href: lines.pagination.next }}
          />
        ) : undefined
      }
    >
      <LinkTabs label={texts.tabsLabel} tabs={lines.tabs.map((tab) => ({ href: tab.href, label: tab.label, current: tab.current }))} />
      {rows.length === 0 ? (
        <EmptyState>{texts.empty}</EmptyState>
      ) : (
        <Table
          caption={texts.tabs[kind]}
          captionHidden
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          missingLabel={missing}
        />
      )}
    </Card>
  );
}

function Preview(props: PreviewStep & { fileHref: string; texts: CatalogueImportTexts["preview"] }) {
  const { importId, file, counts, notes, largeDelete, errors, moreErrors, sample, applyAction, fileHref, texts } = props;
  const blocked = errors.length > 0 || props.blockedNotice !== undefined;
  // What the counts were computed with: the server checks them against the prepared import.
  const applied: Record<string, string> = { importId, refColumn: encodeKey(props.refColumn) };
  if (props.deleteAbsent) applied.deleteAbsent = "on";
  if (props.removeMissingColumns) applied.removeMissingColumns = "on";
  return (
    <>
      <dl className={styles.fileFacts} aria-label={texts.fileTitle}>
        <div>
          <dt className="bc-sr-only">{texts.fileTitle}</dt>
          <dd className={styles.fileName}>{file.name}</dd>
        </div>
        <div>
          <dt>{texts.encoding}</dt>
          <dd>{file.encoding}</dd>
        </div>
        <div>
          <dt>{texts.separator}</dt>
          <dd>{file.separator}</dd>
        </div>
        <div>
          <dt>{texts.lines}</dt>
          <dd>{file.lines}</dd>
        </div>
        <div>
          <dt>{texts.columns}</dt>
          <dd>{file.columns}</dd>
        </div>
      </dl>
      {props.blockedNotice !== undefined && (
        // InlineAlert's role prop, not a DOM element that could be an <output>.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <InlineAlert tone="danger" role="alert">
          {props.blockedNotice}
        </InlineAlert>
      )}
      {errors.length > 0 && (
        <Card title={texts.errorsTitle} aside={texts.errorsMeta} flush>
          <ul className={styles.lineErrors}>
            {errors.map((e) => (
              <li key={`${e.line}-${e.code}`}>
                <span className={styles.lineNo}>{fill(texts.line, { line: e.line })}</span>
                <span>{fill(texts.lineErrors[e.code === "duplicate_ref" && e.oneOtherLine ? "duplicate_ref_one" : e.code], { ref: e.ref ?? "", lines: e.lines ?? "" })}</span>
              </li>
            ))}
          </ul>
          {moreErrors !== undefined && <p className={styles.more}>{fill(texts.moreErrors, { count: moreErrors })}</p>}
        </Card>
      )}
      {props.shortNotice !== undefined && <InlineAlert tone="warn">{props.shortNotice}</InlineAlert>}
      <Counts title={texts.countsTitle} meta={texts.countsMeta} counts={counts} notes={notes} warn={largeDelete ? "deleted" : undefined} texts={texts.counts} />
      {props.lines !== undefined && <Lines lines={props.lines} texts={texts.review} missing={texts.missing} />}
      <ImportOptions
        importId={importId}
        fileColumns={props.fileColumns}
        refColumn={props.refColumn}
        newColumns={props.newColumns}
        missingColumns={props.missingColumns}
        deleteAbsent={props.deleteAbsent}
        removeMissingColumns={props.removeMissingColumns}
        action={props.optionsAction}
        texts={texts.options}
      />
      {props.roles !== undefined && <ProposedRoles roles={props.roles} texts={texts.roles} />}
      <Card title={texts.sampleTitle} aside={texts.sampleMeta} flush>
        <Table
          caption={texts.sampleTitle}
          captionHidden
          columns={sample.columns.map((header, i) => ({
            key: `${i}`,
            header,
            render: (row: { line: number; cells: string[] }) =>
              row.cells[i] ? <span className={styles.cell}>{row.cells[i]}</span> : undefined,
          }))}
          // Two lines of a file can be identical: key by position.
          rows={sample.rows.map((cells, line) => ({ line, cells }))}
          rowKey={(row) => String(row.line)}
          missingLabel={texts.missing}
        />
      </Card>
      <ImportApplyForm action={applyAction} className={styles.apply}>
        <Hidden values={applied} />
        {largeDelete && !blocked && (
          <div className={styles.confirm}>
            <InlineAlert tone="warn">{fill(texts.largeDelete, largeDelete)}</InlineAlert>
            <Checkbox name="confirmDelete" required label={fill(texts.confirmDelete, largeDelete)} />
          </div>
        )}
        <div className={styles.formActions}>
          <Button href={fileHref}>{texts.cancel}</Button>
          {blocked ? (
            <Button variant="primary" disabled disabledReason={props.blockedNotice ?? texts.blocked}>
              {texts.apply}
            </Button>
          ) : (
            <ImportApply label={texts.apply} reason={texts.options.meta}>
              <SubmitButton pendingLabel={texts.applying}>{texts.apply}</SubmitButton>
            </ImportApply>
          )}
        </div>
      </ImportApplyForm>
    </>
  );
}

