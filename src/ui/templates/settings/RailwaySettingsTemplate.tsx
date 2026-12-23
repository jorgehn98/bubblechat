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

export type RailwayProjectTokenRow = {
  /** The project's id. */
  id: string;
  name: string;
  environmentId: string;
  /** Shown instead of the id; null when Railway did not give it. */
  environmentName: string | null;
  status: "connected" | "failed";
  /** The last day read, preformatted; null before the first. */
  through: string | null;
  /** The last failure in words, with its code. */
  error: { text: string; code: string } | null;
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
    warning: { title: string; text: string; advice: string; projects: string };
    sync: { label: string; pending: string };
    disconnect: { trigger: string; title: string; description: string; confirm: string };
    cancel: string;
    connect: { title: string; token: string; tokenHelp: string; workspace: string; workspaceHelp: string; submit: string; submitting: string };
  };
  projectTokens: {
    title: string;
    explain: string;
    columns: { project: string; environment: string; through: string; status: string; actions: string };
    status: Record<RailwayProjectTokenRow["status"], string>;
    never: string;
    empty: string;
    /** In place of the form while a workspace token is connected. */
    workspaceConnected: string;
    /** In place of the workspace form while there are project tokens. */
    workspaceBlocked: string;
    form: { title: string; token: string; tokenHelp: string; project: string; projectHelp: string; newProject: string; submit: string; submitting: string };
    /** `title` takes `{name}`. */
    remove: { trigger: string; title: string; description: string; confirm: string };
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
  /** The project tokens: with any, the workspace token is not offered, and the other way round. */
  projectTokens: { rows: RailwayProjectTokenRow[] };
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
  /** The project chosen when a token was refused, and the errors; the token itself never comes back. */
  projectTokenForm?: { projectId?: string; errors?: { token?: string; form?: string } };
  priceErrors?: { price?: string };
  /** What was chosen and typed in the price form when it was refused: fixing the price keeps its measurement. */
  priceValues?: { measurement: string; usdPerUnit: string };
  actions: {
    /** Fields token and workspaceId. */
    connect: FormAction;
    disconnect: FormAction;
    syncNow: FormAction;
    refreshProjects: FormAction;
    /** Fields token and projectId (empty: a new project). */
    saveProjectToken: FormAction;
    removeProjectToken: (projectId: string) => FormAction;
    /** Fields measurement and usdPerUnit. */
    setPrice: FormAction;
  };
  notice?: { tone: "success" | "danger"; text: string };
  /**
   * Each changes with the results of its own form, whose fields are uncontrolled and mount again with what they carry.
   * Each form keys on it with its own prefix: two siblings with the same key make React keep a stale copy of one of them.
   */
  formKey?: { token: number; connect: number; price: number };
};

/** Ajustes · Railway: the project tokens or the workspace token, the sync state, the cached projects and the price table. */
export function RailwaySettingsTemplate({
  texts,
  hrefs,
  connection,
  projectTokens,
  projects,
  prices,
  connectForm = {},
  projectTokenForm = {},
  priceErrors = {},
  priceValues,
  actions,
  notice,
  formKey,
}: RailwaySettingsTemplateProps) {
  const c = texts.connection;
  const p = texts.projects;
  const pr = texts.prices;
  const pt = texts.projectTokens;
  const { status } = connection;
  const connected = status !== "disconnected";
  const tokenMode = projectTokens.rows.length > 0;
  const errors = connectForm.errors ?? {};
  const tokenErrors = projectTokenForm.errors ?? {};

  const tokenColumns: Array<Column<RailwayProjectTokenRow>> = [
    { key: "project", header: pt.columns.project, phone: "title", render: (row) => <span className={styles.strong}>{row.name}</span> },
    {
      key: "environment",
      header: pt.columns.environment,
      render: (row) => row.environmentName ?? <span className={styles.mono}>{row.environmentId}</span>,
    },
    { key: "through", header: pt.columns.through, render: (row) => row.through ?? <span className={styles.muted}>{pt.never}</span> },
    {
      key: "status",
      header: pt.columns.status,
      phone: "side",
      render: (row) => (
        <span className={styles.source}>
          <StatusPill tone={TONE[row.status]}>{pt.status[row.status]}</StatusPill>
          {row.error !== null && (
            <span className={styles.note}>
              {row.error.text} <code className={styles.code}>{row.error.code}</code>
            </span>
          )}
        </span>
      ),
    },
    {
      key: "actions",
      header: <span className="bc-sr-only">{pt.columns.actions}</span>,
      align: "end",
      render: (row) => (
        <ConfirmDialog
          trigger={{
            label: (
              <>
                {pt.remove.trigger}
                <span className="bc-sr-only"> {row.name}</span>
              </>
            ),
            variant: "danger",
            size: "sm",
          }}
          title={fill(pt.remove.title, { name: row.name })}
          description={pt.remove.description}
          confirmLabel={pt.remove.confirm}
          cancelLabel={c.cancel}
          destructive
          action={actions.removeProjectToken(row.id)}
        />
      ),
    },
  ];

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
      {/* The recommended way first: a token that can only touch its own project. */}
      <Card
        title={pt.title}
        flush
        aside={
          tokenMode && (
            <form action={actions.syncNow}>
              <SubmitButton variant="secondary" size="sm" icon="refresh" pendingLabel={c.sync.pending}>
                {c.sync.label}
              </SubmitButton>
            </form>
          )
        }
      >
        <Table
          caption={pt.title}
          captionHidden
          columns={tokenColumns}
          rows={projectTokens.rows}
          rowKey={(row) => row.id}
          empty={<EmptyState>{pt.empty}</EmptyState>}
        />
      </Card>

      {connected ? (
        <Card title={pt.form.title}>
          <p className={styles.note}>{pt.workspaceConnected}</p>
        </Card>
      ) : (
        <form key={`token-${formKey?.token}`} action={actions.saveProjectToken}>
          <Card
            title={pt.form.title}
            footer={
              // The screen's one primary only while nothing is connected: there it is the way forward.
              <SubmitButton variant={tokenMode ? "secondary" : "primary"} pendingLabel={pt.form.submitting}>
                {pt.form.submit}
              </SubmitButton>
            }
          >
            <div className={styles.stack}>
              <p className={styles.note}>{pt.explain}</p>
              {tokenErrors.form !== undefined && (
                <InlineAlert tone="danger" role="alert">
                  {tokenErrors.form}
                </InlineAlert>
              )}
              <div className={styles.fields}>
                {/* Never given a value, not even after a refusal: a pasted token is not sent back to the browser. */}
                <Field label={pt.form.token} help={pt.form.tokenHelp} error={tokenErrors.token}>
                  {(f) => <Input {...f} type="password" name="token" autoComplete="off" spellCheck={false} />}
                </Field>
                {tokenMode && (
                  <Field label={pt.form.project} help={pt.form.projectHelp}>
                    {(f) => (
                      <Select {...f} name="projectId" defaultValue={projectTokenForm.projectId ?? ""}>
                        <option value="">{pt.form.newProject}</option>
                        {projectTokens.rows.map((row) => (
                          <option key={row.id} value={row.id}>
                            {row.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                )}
              </div>
            </div>
          </Card>
        </form>
      )}

      <Card title={c.title} aside={!tokenMode && <StatusPill tone={TONE[status]}>{c.status[status]}</StatusPill>}>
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
          <p className={styles.note}>{tokenMode ? pt.workspaceBlocked : c.explain[status]}</p>
          <InlineAlert tone="warn">
            <b>{c.warning.title}</b> {c.warning.text} {c.warning.advice} {c.warning.projects}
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
          {status !== "connected" && !tokenMode && (
            <form key={`connect-${formKey?.connect}`} action={actions.connect} className={styles.section}>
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
                {/* Secondary: while nothing is connected, the screen's one primary is the project token's (the recommended way). */}
                <SubmitButton variant="secondary" pendingLabel={c.connect.submitting}>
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

      <form key={`price-${formKey?.price}`} action={actions.setPrice}>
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
