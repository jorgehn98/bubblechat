import Link from "next/link";
import { useId } from "react";
import type { ReactNode } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { Card } from "../../data/Card";
import { Coat, CoatTag } from "../../data/Coat";
import { Table } from "../../data/Table";
import type { Column } from "../../data/Table";
import { ConfirmDialog } from "../../feedback/ConfirmDialog";
import { EmptyState } from "../../feedback/EmptyState";
import { Finding } from "../../feedback/Finding";
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusSlot } from "../../feedback/StatusSlot";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import { fill } from "../fill";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";
import { CopyButton } from "../../controls/CopyButton";
import { AlertsTab } from "./AlertsTab";
import type { AlertsTabProps } from "./AlertsTab";
import { IngestTab } from "./IngestTab";
import type { IngestTabProps } from "./IngestTab";
import styles from "./client.module.css";
import { OPENROUTER_KEY_FIELD, OpenRouterCard } from "./OpenRouterCard";
import type { OpenRouterCardProps, OpenRouterCardTexts } from "./OpenRouterCard";
import { SpendTab } from "./SpendTab";
import type { SpendTabProps } from "./SpendTab";

export type ClientUserRow = {
  id: string;
  name: string;
  email: string;
  /** temporary: must change the temporary password at the next sign-in. */
  status: "temporary" | "active" | "disabled";
};

export type ClientBotRow = {
  id: string;
  name: string;
  href: string;
  status: "active" | "paused";
  appearances: Array<{ id: string; name: string; coat: string }>;
};

export type ClientDetailTexts = {
  status: { active: string; archived: string };
  rename: string;
  /** `title` takes `{name}`, the client's name. */
  archive: { trigger: string; title: string; description: string; confirm: string };
  cancel: string;
  /** Shown while archived: access is denied to its users and bots. */
  archived: string;
  restore: string;
  sectionsLabel: string;
  tabs: { users: string; bots: string; openrouter: string; spend: string; alerts: string; ingest: string };
  users: {
    title: string;
    columns: { name: string; email: string; status: string; actions: string };
    status: { temporary: string; active: string; disabled: string };
    never: string;
    /** `title` takes `{name}`, the user's name. */
    resetPassword: { trigger: string; title: string; description: string; confirm: string };
    /** `title` takes `{name}`, the user's name. */
    deactivate: { trigger: string; title: string; description: string; confirm: string };
    /** Re-enables a deactivated user; nothing to confirm. */
    activate: string;
    empty: string;
    emptyAction: string;
  };
  newUser: {
    title: string;
    email: string;
    name: string;
    /** The temporary password is generated: it is shown once and must be changed at the first sign-in. */
    passwordHelp: string;
    submit: string;
    submitting: string;
  };
  oneTime: {
    /** Takes `{email}`, e.g. "Contraseña temporal de {email}:". */
    intro: string;
    /** It will not be shown again. */
    once: string;
    copy: string;
    copied: string;
    copyFailed: string;
  };
  bots: {
    title: string;
    columns: { name: string; status: string; appearances: string };
    status: { active: string; paused: string };
    empty: string;
  };
  openrouter: OpenRouterTexts;
};

export type OpenRouterTexts = OpenRouterCardTexts & {
  /** The finding of an account that is pending or failed: bots are unavailable meanwhile. */
  finding: {
    label: string;
    pending: string;
    /** Takes `{error}`, the sentence of the last error. */
    failed: string;
    retry: string;
    retrying: string;
    /** The action when no management key allows a retry: it goes to the key field. */
    paste: string;
  };
};

export type ClientDetailTemplateProps = {
  texts: ClientDetailTexts;
  client: { name: string; coat: string; status: "active" | "archived"; subtitle: string };
  section: "users" | "bots" | "openrouter" | "spend" | "alerts" | "ingest";
  /** Route of each tab; the OpenRouter, Gasto, Alerts and API ones only when the page has them. */
  tabs: { users: string; bots: string; openrouter?: string; spend?: string; alerts?: string; ingest?: string };
  /** Meta right of each list title, preformatted (e.g. "3 usuarios"). */
  meta?: { users?: string; bots?: string };
  actions: {
    renameHref: string;
    archive: FormAction;
    restore: FormAction;
    /** Per user: a Server Function bound to the id. */
    resetPassword: (userId: string) => FormAction;
    deactivate: (userId: string) => FormAction;
    activate: (userId: string) => FormAction;
    /** Receives `email` and `name`; the result carries the generated temporary password. */
    createUser: FormAction;
  };
  users: ClientUserRow[];
  bots: ClientBotRow[];
  newUser?: {
    values?: { email?: string; name?: string };
    errors?: { email?: string; name?: string };
    /** A failure that is not about one field. */
    formError?: string;
  };
  /** The client's OpenRouter account: its tab, and the finding while it is pending or failed. Admin only, like the page. */
  openrouter?: Omit<OpenRouterCardProps, "texts" | "actions" | "clientActive"> & {
    actions: OpenRouterCardProps["actions"] & {
      /** Queues the account again, or with the workspace of the form. */
      retry: FormAction;
    };
  };
  /**
   * The Gasto tab: the month's spend, price and infrastructure source of the client, given while it is the section.
   * Admin only, like the page. `attempt` mounts the price and source forms again when it changes: they are
   * uncontrolled and a result may carry other values.
   */
  spend?: SpendTabProps & { attempt?: number };
  /** The Alerts tab: the client's alerts key and how to connect n8n, given while it is the section. Admin only, like the page. */
  alerts?: AlertsTabProps;
  /** The API tab: the client's ingest key, endpoints and how to connect n8n, given while it is the section. Admin only, like the page. */
  ingest?: IngestTabProps;
  /** Result of the last row or status action (archive, restore, reset, deactivate). */
  notice?: { tone: "success" | "danger"; text: string };
  /** Right after creating a user or assigning a temporary password: shown this once. */
  oneTimePassword?: { email: string; password: string };
};

const USER_TONE = { temporary: "warn", active: "ok", disabled: "neutral" } as const;

/** A row action's label with the row's name for screen readers: otherwise every row's button reads the same. */
const named = (label: string, name: string) => (
  <>
    {label}
    <span className="bc-sr-only"> {name}</span>
  </>
);

export function ClientDetailTemplate({
  texts,
  client,
  section,
  tabs,
  meta = {},
  actions,
  users,
  bots,
  newUser = {},
  openrouter,
  spend,
  alerts,
  ingest,
  oneTimePassword,
  notice,
}: ClientDetailTemplateProps) {
  const archived = client.status === "archived";
  const newUserEmailId = useId();
  const u = texts.users;

  const userColumns: Array<Column<ClientUserRow>> = [
    { key: "name", header: u.columns.name, emphasis: true, render: (row) => <b className={styles.strong}>{row.name}</b> },
    { key: "email", header: u.columns.email, render: (row) => <span className={styles.email}>{row.email}</span> },
    {
      key: "status",
      header: u.columns.status,
      render: (row) => <StatusPill tone={USER_TONE[row.status]}>{u.status[row.status]}</StatusPill>,
    },
  ];
  if (!archived) {
    userColumns.push({
      key: "actions",
      header: <span className="bc-sr-only">{u.columns.actions}</span>,
      align: "end",
      render: (row) => (
        <span className={styles.rowActions}>
          <ConfirmDialog
            trigger={{ label: named(u.resetPassword.trigger, row.name), icon: "lock", size: "sm" }}
            title={fill(u.resetPassword.title, { name: row.name })}
            description={u.resetPassword.description}
            confirmLabel={u.resetPassword.confirm}
            cancelLabel={texts.cancel}
            action={actions.resetPassword(row.id)}
          />
          {row.status === "disabled" ? (
            <form action={actions.activate(row.id)}>
              <SubmitButton variant="secondary" size="sm" pendingLabel={u.activate}>
                {named(u.activate, row.name)}
              </SubmitButton>
            </form>
          ) : (
            <ConfirmDialog
              trigger={{ label: named(u.deactivate.trigger, row.name), size: "sm" }}
              title={fill(u.deactivate.title, { name: row.name })}
              description={u.deactivate.description}
              confirmLabel={u.deactivate.confirm}
              cancelLabel={texts.cancel}
              destructive
              action={actions.deactivate(row.id)}
            />
          )}
        </span>
      ),
    });
  }

  const botColumns: Array<Column<ClientBotRow>> = [
    {
      key: "name",
      header: texts.bots.columns.name,
      render: (row) => (
        <Link href={row.href} className={styles.name}>
          {row.name}
        </Link>
      ),
    },
    {
      key: "status",
      header: texts.bots.columns.status,
      render: (row) =>
        row.status === "active" ? (
          <StatusPill tone="ok">{texts.bots.status.active}</StatusPill>
        ) : (
          <StatusPill tone="neutral">{texts.bots.status.paused}</StatusPill>
        ),
    },
    {
      key: "appearances",
      header: texts.bots.columns.appearances,
      render: (row) =>
        row.appearances.length === 0 ? null : (
          <span className={styles.tags}>
            {row.appearances.map((a) => (
              <CoatTag key={a.id} color={a.coat}>
                {a.name}
              </CoatTag>
            ))}
          </span>
        ),
    },
  ];

  let body: ReactNode;
  if (section === "openrouter" && openrouter !== undefined && tabs.openrouter !== undefined) {
    const { actions: orActions, ...card } = openrouter;
    body = <OpenRouterCard {...card} clientActive={!archived} actions={orActions} texts={texts.openrouter} />;
  } else if (section === "spend" && spend !== undefined && tabs.spend !== undefined) {
    const { attempt, ...tab } = spend;
    body = <SpendTab {...tab} formKey={attempt} />;
  } else if (section === "alerts" && alerts !== undefined && tabs.alerts !== undefined) {
    body = <AlertsTab {...alerts} />;
  } else if (section === "ingest" && ingest !== undefined && tabs.ingest !== undefined) {
    body = <IngestTab {...ingest} />;
  } else if (section === "bots") {
    body = (
      <Card title={texts.bots.title} aside={meta.bots} flush>
        <Table
          caption={texts.bots.title}
          captionHidden
          columns={botColumns}
          rows={bots}
          rowKey={(row) => row.id}
          empty={<EmptyState>{texts.bots.empty}</EmptyState>}
        />
      </Card>
    );
  } else {
    const usersCard = (
      <Card title={u.title} aside={meta.users} flush>
        <Table
          caption={u.title}
          captionHidden
          columns={userColumns}
          rows={users}
          rowKey={(row) => row.id}
          missingLabel={u.never}
          empty={
            <EmptyState
              action={
                archived ? undefined : (
                  <Button variant="ink" href={`#${newUserEmailId}`} iconEnd="arrow">
                    {u.emptyAction}
                  </Button>
                )
              }
            >
              {u.empty}
            </EmptyState>
          }
        />
      </Card>
    );
    // The users table needs the full width for its row actions: the form goes under it.
    body = (
      <>
        {usersCard}
        {!archived && (
          <NewUserCard texts={texts.newUser} action={actions.createUser} emailId={newUserEmailId} {...newUser} />
        )}
      </>
    );
  }

  // While the account is pending or failed the client's bots are seen as unavailable: it is the page's finding.
  const f = texts.openrouter.finding;
  // One primary per screen: the finding's action is the primary only where nothing else on the screen is.
  const findingVariant = section === "openrouter" ? "primary" : "secondary";
  const finding =
    openrouter !== undefined && !archived && (openrouter.status === "pending" || openrouter.status === "failed") ? (
    <Finding
      tone={openrouter.status === "failed" ? "danger" : "warn"}
      label={f.label}
      action={
        openrouter.managementAvailable ? (
          <form action={openrouter.actions.retry}>
            <SubmitButton variant={findingVariant} pendingLabel={f.retrying}>
              {f.retry}
            </SubmitButton>
          </form>
        ) : (
          <Button variant={findingVariant} href={`${tabs.openrouter ?? ""}#${OPENROUTER_KEY_FIELD}`}>
            {f.paste}
          </Button>
        )
      }
    >
      {openrouter.status === "failed" ? fill(f.failed, { error: openrouter.error?.text ?? "" }) : f.pending}
    </Finding>
  ) : null;

  return (
    <>
      <PageHeader
        title={
          <span className={styles.named}>
            <Coat color={client.coat} size="lg" />
            {client.name}
          </span>
        }
        status={
          archived ? (
            <StatusPill tone="neutral">{texts.status.archived}</StatusPill>
          ) : (
            <StatusPill tone="ok">{texts.status.active}</StatusPill>
          )
        }
        subtitle={client.subtitle}
        aside={
          <span className={styles.headActions}>
            <Button href={actions.renameHref}>{texts.rename}</Button>
            {!archived && (
              <ConfirmDialog
                trigger={{ label: texts.archive.trigger, variant: "danger" }}
                title={fill(texts.archive.title, { name: client.name })}
                description={texts.archive.description}
                confirmLabel={texts.archive.confirm}
                cancelLabel={texts.cancel}
                destructive
                action={actions.archive}
              />
            )}
          </span>
        }
      />
      <StatusSlot tone={notice?.tone}>{notice?.text}</StatusSlot>
      {archived && (
        <InlineAlert
          tone="warn"
          action={
            <form action={actions.restore}>
              <Button type="submit" size="sm" icon="refresh">
                {texts.restore}
              </Button>
            </form>
          }
        >
          {texts.archived}
        </InlineAlert>
      )}
      {/* Shown this once and far above the control that asked for it: the focus goes to it. */}
      <StatusSlot
        focusKey={oneTimePassword?.password}
        action={
          oneTimePassword && (
            <CopyButton
              value={oneTimePassword.password}
              label={texts.oneTime.copy}
              copiedLabel={texts.oneTime.copied}
              failedLabel={texts.oneTime.copyFailed}
            />
          )
        }
      >
        {oneTimePassword && (
          <>
            {fill(texts.oneTime.intro, { email: oneTimePassword.email })} <code className={styles.secret}>{oneTimePassword.password}</code>{" "}
            {texts.oneTime.once}
          </>
        )}
      </StatusSlot>
      {finding}
      <LinkTabs
        label={texts.sectionsLabel}
        tabs={[
          { href: tabs.users, label: texts.tabs.users, current: section === "users" },
          { href: tabs.bots, label: texts.tabs.bots, current: section === "bots" },
          ...(openrouter !== undefined && tabs.openrouter !== undefined
            ? [{ href: tabs.openrouter, label: texts.tabs.openrouter, current: section === "openrouter" }]
            : []),
          ...(tabs.spend !== undefined ? [{ href: tabs.spend, label: texts.tabs.spend, current: section === "spend" }] : []),
          ...(tabs.alerts !== undefined ? [{ href: tabs.alerts, label: texts.tabs.alerts, current: section === "alerts" }] : []),
          ...(tabs.ingest !== undefined ? [{ href: tabs.ingest, label: texts.tabs.ingest, current: section === "ingest" }] : []),
        ]}
      />
      {body}
    </>
  );
}

function NewUserCard({
  texts,
  action,
  emailId,
  values = {},
  errors = {},
  formError,
}: {
  texts: ClientDetailTexts["newUser"];
  action: FormAction;
  /** The empty users list links here. */
  emailId: string;
  values?: { email?: string; name?: string };
  errors?: { email?: string; name?: string };
  formError?: string;
}) {
  return (
    <form action={action}>
      <Card
        title={texts.title}
        footer={
          <SubmitButton icon="plus" pendingLabel={texts.submitting}>
            {texts.submit}
          </SubmitButton>
        }
      >
        <div className={styles.fields}>
          <StatusSlot tone="danger" className={styles.full}>
            {formError}
          </StatusSlot>
          <Field label={texts.email} error={errors.email} id={emailId}>
            {(p) => <Input {...p} type="email" name="email" required autoComplete="off" defaultValue={values.email} />}
          </Field>
          <Field label={texts.name} error={errors.name}>
            {(p) => <Input {...p} name="name" required autoComplete="off" defaultValue={values.name} />}
          </Field>
          <p className={styles.note}>{texts.passwordHelp}</p>
        </div>
      </Card>
    </form>
  );
}
