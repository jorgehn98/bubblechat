import { useId } from "react";

import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import type { FieldControlProps } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { cx } from "../../cx";
import { InlineAlert } from "../../feedback/InlineAlert";
import { Icon } from "../../icons/Icon";
import { PageHeader } from "../../layout/PageHeader";
import { AuthLayout } from "../auth/AuthLayout";
import type { AuthLayoutProps } from "../auth/AuthLayout";
import styles from "../auth/auth.module.css";
import type { FormAction } from "../form-action";

export type LoginTexts = {
  title: string;
  lead: string;
  email: string;
  password: string;
  submit: string;
  submitting: string;
  /** There is no recovery by email in v1: "ask your administrator". */
  noRecovery: string;
};

export type LoginTemplateProps = Omit<AuthLayoutProps, "children"> & {
  texts: LoginTexts;
  /** Receives `email` and `password`. */
  action: FormAction;
  /**
   * The one sentence shown for every failure (wrong password, unknown user,
   * rate limit…), so the screen never tells which one happened (SC-04).
   */
  error?: string;
  /** Optional extra notice, e.g. "try again in a few minutes". */
  notice?: string;
  pending?: boolean;
  /** The email typed before a failed attempt. */
  email?: string;
};

export function LoginTemplate({ texts, action, error, notice, pending = false, email, ...layout }: LoginTemplateProps) {
  const errorId = useId();
  // The generic error is about both fields: link it to each one.
  const control = (p: FieldControlProps) => ({
    ...p,
    "aria-describedby": cx(p["aria-describedby"], error !== undefined && errorId) || undefined,
    "aria-invalid": error !== undefined || undefined,
  });

  return (
    <AuthLayout {...layout}>
      <PageHeader title={texts.title} subtitle={texts.lead} />
      <form action={action} method="post" className={styles.form}>
        {notice !== undefined && (
          // InlineAlert's role prop, not a DOM element that could be an <output>.
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
          <InlineAlert tone="warn" role="status">
            {notice}
          </InlineAlert>
        )}
        {error !== undefined && (
          <div id={errorId}>
            <InlineAlert tone="danger" role="alert">
              {error}
            </InlineAlert>
          </div>
        )}
        <Field label={texts.email}>
          {(p) => <Input {...control(p)} type="email" name="email" autoComplete="username" required defaultValue={email} />}
        </Field>
        <Field label={texts.password}>
          {(p) => <Input {...control(p)} type="password" name="password" autoComplete="current-password" required />}
        </Field>
        <Button type="submit" variant="primary" loading={pending} loadingLabel={texts.submitting} className={styles.submit}>
          {texts.submit}
        </Button>
      </form>
      <p className={styles.note}>
        <Icon name="info" size="sm" />
        <span>{texts.noRecovery}</span>
      </p>
    </AuthLayout>
  );
}
