import Link from "next/link";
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
import { InlineAlert } from "../../feedback/InlineAlert";
import { StatusPill } from "../../feedback/StatusPill";
import { PageHeader } from "../../layout/PageHeader";
import { LinkTabs } from "../../navigation/LinkTabs";
import type { FormAction } from "../form-action";
import { CopyButton } from "./CopyButton";
import styles from "./client.module.css";

export type ClientUserRow = {
  id: string;
  name: string;
  email: string;
  /** temporary: must change the temporary password at the next sign-in. */
  status: "temporary" | "active" | "disabled";
  /** Preformatted; null when the user never signed in. */
  lastAccess: string | null;
};

export type ClientBotRow = {
  id: string;
  name: string;
  href: string;
  status: "active" | "paused";
  appearances: Array<{ name: string; coat: string }>;
};

export type ClientDetailTexts = {
  status: { active: string; archived: string };
  rename: string;
  archive: { trigger: string; title: (client: string) => string; description: string; confirm: string };
  cancel: string;
  /** Shown while archived: access is denied to its users and bots. */
  archived: string;
  restore: string;
  sectionsLabel: string;
  tabs: { users: string; bots: string };
  users: {
    title: string;
    columns: { name: string; email: string; status: string; lastAccess: string; actions: string };
    status: { temporary: string; active: string; disabled: string };
    never: string;
    resetPassword: { trigger: string; title: (name: string) => string; description: string; confirm: string };
    deactivate: { trigger: string; title: (name: string) => string; description: string; confirm: string };
    empty: string;
    emptyAction: string;
  };
  newUser: {
    title: string;
    email: string;
    name: string;
    password: string;
    /** It is shown once and must be changed at the first sign-in. */
    passwordHelp: string;
    submit: string;
    submitting: string;
  };
  oneTime: {
    /** E.g. "Contraseña temporal de marta@example.com:". */
    intro: (email: string) => string;
    /** It will not be shown again. */
    once: string;
    copy: string;
    copied: string;
  };
  bots: {
    title: string;
    columns: { name: string; status: string; appearances: string };
    status: { active: string; paused: string };
    empty: string;
  };
};

export type ClientDetailTemplateProps = {
  texts: ClientDetailTexts;
  client: { name: string; coat: string; status: "active" | "archived"; subtitle: string };
  section: "users" | "bots";
  /** Route of each tab. */
  tabs: { users: string; bots: string };
  /** Meta right of each list title, preformatted (e.g. "3 usuarios"). */
  meta?: { users?: string; bots?: string };
  actions: {
    renameHref: string;
    archive: FormAction;
    restore: FormAction;
    /** Per user: a bound Server Function or a URL that carries the id. */
    resetPassword: (userId: string) => FormAction;
    deactivate: (userId: string) => FormAction;
    /** Receives `email`, `name` and `password`. */
    createUser: FormAction;
  };
  users: ClientUserRow[];
  bots: ClientBotRow[];
  newUser?: {
    values?: { email?: string; name?: string };
    errors?: { email?: string; name?: string; password?: string };
    pending?: boolean;
  };
  /** Right after creating a user or assigning a temporary password: shown this once. */
  oneTimePassword?: { email: string; password: string };
};

const USER_TONE = { temporary: "warn", active: "ok", disabled: "neutral" } as const;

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
  oneTimePassword,
}: ClientDetailTemplateProps) {
  const archived = client.status === "archived";
  const u = texts.users;

  const userColumns: Array<Column<ClientUserRow>> = [
    { key: "name", header: u.columns.name, emphasis: true, render: (row) => <b className={styles.strong}>{row.name}</b> },
    { key: "email", header: u.columns.email, render: (row) => <span className={styles.mono}>{row.email}</span> },
    {
      key: "status",
      header: u.columns.status,
      render: (row) => <StatusPill tone={USER_TONE[row.status]}>{u.status[row.status]}</StatusPill>,
    },
    {
      key: "lastAccess",
      header: u.columns.lastAccess,
      render: (row) => (row.lastAccess === null ? null : <span className={styles.muted}>{row.lastAccess}</span>),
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
            trigger={{ label: u.resetPassword.trigger, icon: "lock", size: "sm" }}
            title={u.resetPassword.title(row.name)}
            description={u.resetPassword.description}
            confirmLabel={u.resetPassword.confirm}
            cancelLabel={texts.cancel}
            action={actions.resetPassword(row.id)}
          />
          {row.status !== "disabled" && (
            <ConfirmDialog
              trigger={{ label: u.deactivate.trigger, size: "sm" }}
              title={u.deactivate.title(row.name)}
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
              <CoatTag key={a.name} color={a.coat}>
                {a.name}
              </CoatTag>
            ))}
          </span>
        ),
    },
  ];

  let body: ReactNode;
  if (section === "bots") {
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
                  <Button variant="ink" href="#new-user-email" iconEnd="arrow">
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
        {!archived && <NewUserCard texts={texts.newUser} action={actions.createUser} {...newUser} />}
      </>
    );
  }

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
                title={texts.archive.title(client.name)}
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
      {archived && (
        <InlineAlert
          tone="warn"
          action={
            <form action={actions.restore} method="post">
              <Button type="submit" size="sm" icon="refresh">
                {texts.restore}
              </Button>
            </form>
          }
        >
          {texts.archived}
        </InlineAlert>
      )}
      {oneTimePassword && (
        <InlineAlert
          tone="success"
          // InlineAlert's role prop, not a DOM element that could be an <output>.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          role="status"
          action={<CopyButton value={oneTimePassword.password} label={texts.oneTime.copy} copiedLabel={texts.oneTime.copied} />}
        >
          {texts.oneTime.intro(oneTimePassword.email)} <code className={styles.secret}>{oneTimePassword.password}</code>{" "}
          {texts.oneTime.once}
        </InlineAlert>
      )}
      <LinkTabs
        label={texts.sectionsLabel}
        tabs={[
          { href: tabs.users, label: texts.tabs.users, current: section === "users" },
          { href: tabs.bots, label: texts.tabs.bots, current: section === "bots" },
        ]}
      />
      {body}
    </>
  );
}

function NewUserCard({
  texts,
  action,
  values = {},
  errors = {},
  pending = false,
}: {
  texts: ClientDetailTexts["newUser"];
  action: FormAction;
  values?: { email?: string; name?: string };
  errors?: { email?: string; name?: string; password?: string };
  pending?: boolean;
}) {
  return (
    <form action={action} method="post">
      <Card
        title={texts.title}
        footer={
          <Button type="submit" variant="primary" icon="plus" loading={pending} loadingLabel={texts.submitting}>
            {texts.submit}
          </Button>
        }
      >
        <div className={styles.fields}>
          <Field label={texts.email} error={errors.email} id="new-user-email">
            {(p) => <Input {...p} type="email" name="email" required autoComplete="off" defaultValue={values.email} />}
          </Field>
          <Field label={texts.name} error={errors.name}>
            {(p) => <Input {...p} name="name" required autoComplete="off" defaultValue={values.name} />}
          </Field>
          <Field label={texts.password} help={texts.passwordHelp} error={errors.password}>
            {(p) => (
              <Input
                {...p}
                name="password"
                required
                autoComplete="off"
                spellCheck={false}
                className={styles.mono}
              />
            )}
          </Field>
        </div>
      </Card>
    </form>
  );
}
