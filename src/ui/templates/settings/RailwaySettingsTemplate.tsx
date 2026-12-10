import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { SettingsFrame } from "./SettingsFrame";
import type { SettingsFrameTexts, SettingsHrefs } from "./SettingsFrame";
import styles from "./settings.module.css";

export type RailwayStatus = "connected" | "failed" | "disconnected";
const TONE = { connected: "ok", failed: "danger", disconnected: "neutral" } as const;

export type RailwayProjectRow = {
  id: string;
  name: string;
  services: string[];
  /** The clients it is linked to, whole or by service. */
  clients: string[];
  /** Deleted in Railway: its past usage still counts. */
  deleted: boolean;
};

export type RailwayPriceRow = {
  id: string;
  /** E.g. "CPU". */
  measurement: string;
  /** E.g. "vCPU·minuto". */
  unit: string;
  /** USD per unit, fixed decimals, preformatted. */
  price: string;
  /** The day it starts to apply, preformatted. */
  from: string;
};

export type RailwaySettingsTexts = {
  frame: SettingsFrameTexts;
  connection: {
    title: string;
    status: Record<RailwayStatus, string>;
    labels: { workspace: string; lastSync: string; error: string };
    never: string;
    /** One sentence by state. */
    explain: { connected: string; failed: string; disconnected: string };
    /** The token can modify every project of the workspace: said before it is pasted and while it is kept. */
    warning: { title: string; text: string; advice: string };
    sync: { label: string; pending: string };
    disconnect: { trigger: string; title: string; description: string; confirm: string };
    cancel: string;
    connect: { title: string; token: string; tokenHelp: string; workspace: string; workspaceHelp: string; submit: string; submitting: string };
  };
  projects: {
    title: string;
    /** Takes `{when}`. */
    refreshed: string;
    refresh: { label: string; pending: string };
    columns: { project: string; services: string; clients: string };
    noServices: string;
    unlinked: string;
    deleted: string;
    empty: string;
    emptyDisconnected: string;
  };
  prices: {
    title: string;
    aside: string;
    columns: { measurement: string; unit: string; price: string; from: string };
    form: {
      title: string;
      measurement: string;
      price: string;
      priceHelp: string;
      /** Takes `{date}`, the first day of the current month. */
      effective: string;
      submit: string;
      submitting: string;
    };
  };
};

export type RailwaySettingsTemplateProps = {
  texts: RailwaySettingsTexts;
  hrefs: SettingsHrefs;
  connection: {
    status: RailwayStatus;
    /** Not a secret: the token itself never reaches a template. */
    workspaceId: string | null;
    /** Preformatted ("hace 12 min"); null if it never synced. */
    lastSync: string | null;
    /** The last failure in words, with its code. */
    error: { text: string; code: string } | null;
  };
  /** Cached projects and services. */
  projects: { rows: RailwayProjectRow[]; refreshed: string | null };
  prices: {
    rows: RailwayPriceRow[];
    /** The measurements a new price can be set for. */
    measurements: Array<{ value: string; label: string }>;
    /** First day of the current month, preformatted: a new price applies from it. */
    effectiveFrom: string;
  };
  /** What was typed in the workspace field when it was refused; there is no such value for the token. */
  connectForm?: { workspaceId?: string; errors?: { token?: string; workspaceId?: string; form?: string } };
  priceErrors?: { price?: string };
  /** What was chosen and typed in the price form when it was refused: fixing the price keeps its measurement. */
  priceValues?: { measurement: string; usdPerUnit: string };
  actions: {
    /** Fields token and workspaceId. */
    connect: FormAction;
    disconnect: FormAction;
    syncNow: FormAction;
    refreshProjects: FormAction;
    /** Fields measurement and usdPerUnit. */
    setPrice: FormAction;
  };
  notice?: { tone: "success" | "danger"; text: string };
  /** Changes with every result: the forms' fields are uncontrolled and mount again with what it carries. */
  formKey?: number;
};

/** Ajustes · Railway: the workspace token, the sync state, the cached projects and the price table. */
export function RailwaySettingsTemplate({
  texts,
  hrefs,
  connection,
  projects,
  prices,
  connectForm = {},
  priceErrors = {},
  priceValues,
  actions,
  notice,
  formKey,
}: RailwaySettingsTemplateProps) {
  const c = texts.connection;
  const p = texts.projects;
  const pr = texts.prices;
  const { status } = connection;
  const connected = status !== "disconnected";
  const errors = connectForm.errors ?? {};

  const projectColumns: Array<Column<RailwayProjectRow>> = [
    {
      key: "project",
      header: p.columns.project,
      phone: "title",
      render: (row) => (
        <span className={styles.source}>
          <span className={styles.strong}>{row.name}</span>
          {row.deleted && <StatusPill tone="neutral">{p.deleted}</StatusPill>}
        </span>
      ),
    },
    {
      key: "services",
      header: p.columns.services,
      render: (row) => (row.services.length === 0 ? <span className={styles.muted}>{p.noServices}</span> : <span className={styles.mono}>{row.services.join(", ")}</span>),
    },
    {
      key: "clients",
      header: p.columns.clients,
      phone: "side",
      render: (row) => (row.clients.length === 0 ? <span className={styles.muted}>{p.unlinked}</span> : row.clients.join(", ")),
    },
  ];

  const priceColumns: Array<Column<RailwayPriceRow>> = [
    { key: "measurement", header: pr.columns.measurement, phone: "title", render: (row) => <span className={styles.strong}>{row.measurement}</span> },
    { key: "unit", header: pr.columns.unit, render: (row) => <span className={styles.mono}>{row.unit}</span> },
    { key: "price", header: pr.columns.price, numeric: true, align: "end", phone: "side", render: (row) => row.price },
    { key: "from", header: pr.columns.from, render: (row) => row.from },
  ];

  return (
    <SettingsFrame texts={texts.frame} current="railway" hrefs={hrefs} notice={notice}>
      <Card title={c.title} aside={<StatusPill tone={TONE[status]}>{c.status[status]}</StatusPill>}>
        <div className={styles.stack}>
          {connected && (
            <dl className={styles.facts}>
              <div>
                <dt>{c.labels.workspace}</dt>
                <dd className={styles.mono}>{connection.workspaceId}</dd>
              </div>
              <div>
                <dt>{c.labels.lastSync}</dt>
                <dd>{connection.lastSync ?? c.never}</dd>
              </div>
              {connection.error !== null && (
                <div>
                  <dt>{c.labels.error}</dt>
                  <dd>
                    {connection.error.text} <code className={styles.code}>{connection.error.code}</code>
                  </dd>
                </div>
              )}
            </dl>
          )}
          <p className={styles.note}>{c.explain[status]}</p>
          <InlineAlert tone="warn">
            <b>{c.warning.title}</b> {c.warning.text} {c.warning.advice}
          </InlineAlert>
          {connected && (
            <div className={styles.actions}>
              <form action={actions.syncNow}>
                <SubmitButton variant="secondary" icon="refresh" pendingLabel={c.sync.pending}>
                  {c.sync.label}
                </SubmitButton>
              </form>
              <ConfirmDialog
                trigger={{ label: c.disconnect.trigger, variant: "danger" }}
                title={c.disconnect.title}
                description={c.disconnect.description}
                confirmLabel={c.disconnect.confirm}
                cancelLabel={c.cancel}
                destructive
                action={actions.disconnect}
              />
            </div>
          )}
          {status !== "connected" && (
            <form key={formKey} action={actions.connect} className={styles.section}>
              <h3 className={styles.subtitle}>{c.connect.title}</h3>
              {errors.form !== undefined && (
                <InlineAlert tone="danger" role="alert">
                  {errors.form}
                </InlineAlert>
              )}
              <div className={styles.fields}>
                {/* Never given a value, not even after a refusal: a pasted token is not sent back to the browser. */}
                <Field label={c.connect.token} help={c.connect.tokenHelp} error={errors.token}>
                  {(f) => <Input {...f} type="password" name="token" autoComplete="off" spellCheck={false} />}
                </Field>
                <Field label={c.connect.workspace} help={c.connect.workspaceHelp} error={errors.workspaceId}>
                  {(f) => <Input {...f} name="workspaceId" autoComplete="off" spellCheck={false} defaultValue={connectForm.workspaceId} />}
                </Field>
              </div>
              <div className={styles.actions}>
                {/* The screen's one primary only where nothing is connected yet: there it is the way forward. */}
                <SubmitButton variant={status === "disconnected" ? "primary" : "secondary"} pendingLabel={c.connect.submitting}>
                  {c.connect.submit}
                </SubmitButton>
              </div>
            </form>
          )}
        </div>
      </Card>

      <Card
        title={p.title}
        flush
        aside={
          <span className={styles.asideRow}>
            {projects.refreshed !== null && <span>{fill(p.refreshed, { when: projects.refreshed })}</span>}
            {connected && (
              <form action={actions.refreshProjects}>
                <SubmitButton variant="secondary" size="sm" icon="refresh" pendingLabel={p.refresh.pending}>
                  {p.refresh.label}
                </SubmitButton>
              </form>
            )}
          </span>
        }
      >
        <Table
          caption={p.title}
          captionHidden
          columns={projectColumns}
          rows={projects.rows}
          rowKey={(row) => row.id}
          empty={<EmptyState>{connected ? p.empty : p.emptyDisconnected}</EmptyState>}
        />
      </Card>

      <Card title={pr.title} aside={pr.aside} flush>
        <Table caption={pr.title} captionHidden columns={priceColumns} rows={prices.rows} rowKey={(row) => row.id} />
      </Card>

      <form key={formKey} action={actions.setPrice}>
        <Card title={pr.form.title} footer={<SubmitButton variant="secondary" pendingLabel={pr.form.submitting}>{pr.form.submit}</SubmitButton>}>
          <div className={styles.stack}>
            <div className={styles.fields}>
              <Field label={pr.form.measurement}>
                {(f) => (
                  <Select {...f} name="measurement" defaultValue={priceValues?.measurement}>
                    {prices.measurements.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={pr.form.price} help={pr.form.priceHelp} error={priceErrors.price}>
                {(f) => <Input {...f} name="usdPerUnit" inputMode="decimal" autoComplete="off" defaultValue={priceValues?.usdPerUnit} />}
              </Field>
            </div>
            <p className={styles.note}>{fill(pr.form.effective, { date: prices.effectiveFrom })}</p>
          </div>
        </Card>
      </form>
    </SettingsFrame>
  );
}
