import { useId } from "react";

import { Checkbox } from "../../controls/Checkbox";
import { CopyButton } from "../../controls/CopyButton";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Select } from "../../controls/Select";
import { cx } from "../../cx";
import { Card } from "../../data/Card";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { Dialog } from "../../feedback/Dialog";
import { EmptyState } from "../../feedback/EmptyState";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { StatusPill } from "../../feedback/StatusPill";
import { Col, Grid } from "../../layout/Grid";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import styles from "./mcp-access.module.css";
import { SettingsFrame } from "./SettingsFrame";
import type { SettingsFrameTexts, SettingsHrefs } from "./SettingsFrame";

export type McpTokenStatus = "active" | "revoked" | "expired";
const TONE = { active: "ok", revoked: "neutral", expired: "neutral" } as const;
const EXPIRY_DAYS = ["30", "90", "365"] as const;

export type McpTokenRow = {
  id: string;
  name: string;
  /** The first characters of the token, to recognise it. Never the token. */
  prefix: string;
  personalData: boolean;
  /** Preformatted, as the two dates below. */
  created: string;
  /** null while it was never used. */
  lastUsed: string | null;
  /** null when it does not expire. */
  expires: string | null;
  status: McpTokenStatus;
};

export type McpAccessTexts = {
  frame: SettingsFrameTexts;
  tokens: {
    title: string;
    columns: {
      name: string;
      prefix: string;
      personalData: string;
      created: string;
      lastUsed: string;
      expires: string;
      status: string;
      actions: string;
    };
    personalData: { yes: string; no: string };
    status: Record<McpTokenStatus, string>;
    /** In "last used" for a token that never was. A token with no expiry says `create.expiry.none`. */
    neverUsed: string;
    empty: string;
    /** `title` takes `{name}`. */
    revoke: { trigger: string; title: string; description: string; confirm: string; cancel: string };
  };
  create: {
    title: string;
    name: { label: string; help: string };
    /** The warning is always on screen, ticked or not. */
    personalData: { label: string; warning: string };
    /** `days` takes `{days}`. */
    expiry: { label: string; none: string; days: string };
    submit: string;
    submitting: string;
    /** Why no more tokens can be created. */
    limit: string;
  };
  created: {
    /** Takes `{name}`. */
    title: string;
    /** Opens the dialog again while the page still holds the token. */
    open: string;
    close: string;
    /** Shown only now; only its hash is stored. */
    once: string;
    personalData: string;
    token: string;
    endpoint: string;
    copy: string;
    copied: string;
    copyFailed: string;
    /** Read after `copy`, so each button says what it copies; `example` takes `{label}`. */
    copyWhat: { token: string; endpoint: string; example: string };
  };
  connect: {
    title: string;
    url: string;
    scope: { label: string; text: string };
    limit: { label: string; text: string };
    lifetime: { label: string; text: string };
  };
};

export type McpAccessTemplateProps = {
  texts: McpAccessTexts;
  hrefs: SettingsHrefs & { mcp: string };
  tokens: McpTokenRow[];
  /** Full URL of the instance's `/api/mcp`. */
  endpoint: string;
  /** Client configurations, shown in the created-token dialog exactly as given. */
  examples: Array<{ label: string; code: string }>;
  /** Right after creating a token: the only render that ever carries it. */
  created?: { name: string; token: string; personalData: boolean };
  /** What was sent and why it was refused. */
  createForm?: {
    values?: { name?: string; personalData?: boolean; expiresInDays?: string };
    errors?: { name?: string; expiresInDays?: string; form?: string };
  };
  /** The instance already has as many active tokens as it can. */
  limitReached?: boolean;
  actions: {
    /** Fields name, personalData ("on" when ticked) and expiresInDays ("" for none). */
    create: FormAction;
    revoke: (tokenId: string) => FormAction;
  };
  notice?: { tone: "success" | "danger"; text: string };
  /** Changes with every result: the create form's fields are uncontrolled and mount again with what it carries. */
  formKey?: number;
};

/** A date of a token's row, or in grey what its absence means. */
function dated(date: string | null, none: string) {
  return <span className={date === null ? cx(styles.nowrap, styles.secondary) : styles.nowrap}>{date ?? none}</span>;
}

/** Ajustes · Acceso MCP: the read-only tokens, the form that creates one and how to connect a client. */
export function McpAccessTemplate({
  texts,
  hrefs,
  tokens,
  endpoint,
  examples,
  created,
  createForm = {},
  limitReached = false,
  actions,
  notice,
  formKey,
}: McpAccessTemplateProps) {
  const warningId = useId();
  const limitId = useId();
  const t = texts.tokens;
  const c = texts.create;
  const k = texts.connect;
  const values = createForm.values ?? {};
  const errors = createForm.errors ?? {};

  const columns: Array<Column<McpTokenRow>> = [
    { key: "name", header: t.columns.name, emphasis: true, render: (row) => <span className={styles.name}>{row.name}</span> },
    { key: "prefix", header: t.columns.prefix, render: (row) => <span className={styles.mono}>{row.prefix}…</span> },
    {
      key: "personalData",
      header: t.columns.personalData,
      // Plain text: the row's one pill is its status (DESIGN §7).
      render: (row) => <span className={styles.secondary}>{row.personalData ? t.personalData.yes : t.personalData.no}</span>,
    },
    { key: "created", header: t.columns.created, render: (row) => <span className={styles.nowrap}>{row.created}</span> },
    // Never used and no expiry are answers, not missing data: they are written out.
    { key: "lastUsed", header: t.columns.lastUsed, render: (row) => dated(row.lastUsed, t.neverUsed) },
    { key: "expires", header: t.columns.expires, render: (row) => dated(row.expires, c.expiry.none) },
    { key: "status", header: t.columns.status, render: (row) => <StatusPill tone={TONE[row.status]}>{t.status[row.status]}</StatusPill> },
    {
      key: "actions",
      header: <span className="bc-sr-only">{t.columns.actions}</span>,
      align: "end",
      render: (row) =>
        // Not null: an inactive token has no action, which is not a missing value.
        row.status !== "active" ? (
          ""
        ) : (
          <ConfirmDialog
            trigger={{
              label: (
                <>
                  {t.revoke.trigger}
                  <span className="bc-sr-only"> {row.name}</span>
                </>
              ),
              variant: "danger",
              size: "sm",
            }}
            title={fill(t.revoke.title, { name: row.name })}
            description={t.revoke.description}
            confirmLabel={t.revoke.confirm}
            cancelLabel={t.revoke.cancel}
            destructive
            action={actions.revoke(row.id)}
          />
        ),
    },
  ];

  const copyable = (value: string, what: string) => (
    <CopyButton
      value={value}
      label={
        <>
          {texts.created.copy}
          <span className="bc-sr-only"> {what}</span>
        </>
      }
      copiedLabel={texts.created.copied}
      failedLabel={texts.created.copyFailed}
    />
  );
  const { copyWhat } = texts.created;

  return (
    <SettingsFrame texts={texts.frame} current="mcp" hrefs={hrefs} notice={notice}>
      {created !== undefined && (
        <div>
          {/* Keyed by the token: another creation opens it again, with the copy buttons reset. */}
          <Dialog
            key={created.token}
            openKey={created.token}
            trigger={{ label: texts.created.open, icon: "lock" }}
            title={fill(texts.created.title, { name: created.name })}
            description={texts.created.once}
            closeLabel={texts.created.close}
            wide
          >
            <div className={styles.stack}>
              {created.personalData && <InlineAlert tone="warn">{texts.created.personalData}</InlineAlert>}
              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.label}>{texts.created.token}</h3>
                  {copyable(created.token, copyWhat.token)}
                </div>
                <code className={styles.secret}>{created.token}</code>
              </div>
              <div className={styles.block}>
                <div className={styles.blockHead}>
                  <h3 className={styles.label}>{texts.created.endpoint}</h3>
                  {copyable(endpoint, copyWhat.endpoint)}
                </div>
                <code className={styles.secret}>{endpoint}</code>
              </div>
              {examples.map((example) => (
                <div key={example.label} className={styles.block}>
                  <div className={styles.blockHead}>
                    <h3 className={styles.label}>{example.label}</h3>
                    {copyable(example.code, fill(copyWhat.example, { label: example.label }))}
                  </div>
                  <pre className={styles.code}>
                    <code>{example.code}</code>
                  </pre>
                </div>
              ))}
            </div>
          </Dialog>
        </div>
      )}

      <Card title={t.title} flush className={styles.tokens}>
        <Table
          caption={t.title}
          captionHidden
          columns={columns}
          rows={tokens}
          rowKey={(row) => row.id}
          empty={<EmptyState>{t.empty}</EmptyState>}
        />
      </Card>

      <Grid>
        <Col>
          <form key={formKey} action={actions.create} className={styles.formWrap}>
            {/* At the limit nothing can be typed or pressed, so Enter cannot send it either. No control can be
                focused to read why, so the reason describes the group. */}
            <fieldset className={styles.fieldset} disabled={limitReached} aria-describedby={limitReached ? limitId : undefined}>
              <Card
                title={c.title}
                footer={
                  <div className={styles.submit}>
                    <SubmitButton pendingLabel={c.submitting} disabled={limitReached}>
                      {c.submit}
                    </SubmitButton>
                    {limitReached && (
                      <span id={limitId} className={styles.reason}>
                        {c.limit}
                      </span>
                    )}
                  </div>
                }
              >
                <div className={styles.stack}>
                  <StatusSlot tone="danger">{errors.form}</StatusSlot>
                  <Field label={c.name.label} help={c.name.help} error={errors.name}>
                    {(p) => <Input {...p} name="name" required maxLength={60} autoComplete="off" defaultValue={values.name} />}
                  </Field>
                  <Field label={c.expiry.label} error={errors.expiresInDays}>
                    {(p) => (
                      <Select {...p} name="expiresInDays" defaultValue={values.expiresInDays ?? ""}>
                        <option value="">{c.expiry.none}</option>
                        {EXPIRY_DAYS.map((days) => (
                          <option key={days} value={days}>
                            {fill(c.expiry.days, { days })}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <div className={styles.block}>
                    <Checkbox
                      name="personalData"
                      label={c.personalData.label}
                      defaultChecked={values.personalData ?? false}
                      aria-describedby={warningId}
                    />
                    <InlineAlert tone="warn" id={warningId}>
                      {c.personalData.warning}
                    </InlineAlert>
                  </div>
                </div>
              </Card>
            </fieldset>
          </form>
        </Col>
        <Col>
          <Card title={k.title}>
            <dl className={styles.facts}>
              <div>
                <dt>{k.url}</dt>
                <dd className={styles.block}>
                  <code className={styles.secret}>{endpoint}</code>
                  <span>{copyable(endpoint, copyWhat.endpoint)}</span>
                </dd>
              </div>
              {[k.scope, k.limit, k.lifetime].map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.text}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </Col>
      </Grid>
    </SettingsFrame>
  );
}
