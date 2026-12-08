import { Button } from "../../controls/Button";
import { Field } from "../../controls/Field";
import { Input } from "../../controls/Input";
import { InlineAlert } from "../../feedback/InlineAlert";
import { PageHeader } from "../../layout/PageHeader";
import { AuthLayout } from "../auth/AuthLayout";
import type { AuthLayoutProps } from "../auth/AuthLayout";
import styles from "../auth/auth.module.css";
import type { FormAction } from "../form-action";
import { SubmitButton } from "../SubmitButton";

export type PasswordChangeTexts = {
  title: string;
  /** Why the change is mandatory. */
  lead: string;
  account: string;
  current: string;
  next: string;
  /** The rules, shown as help under the new password. */
  rules: string;
  confirm: string;
  submit: string;
  submitting: string;
  signOut: string;
};

export type PasswordChangeTemplateProps = Omit<AuthLayoutProps, "children"> & {
  texts: PasswordChangeTexts;
  /** The signed-in user's email. */
  account: string;
  /** Receives `current`, `next` and `confirm`. */
  action: FormAction;
  signOut: FormAction;
  /** A voluntary change (from the user menu) offers the way back to the panel. */
  back?: { href: string; label: string };
  /** Per field, each saying how to fix it (mismatch, too short, same as the temporary one). */
  errors?: { current?: string; next?: string; confirm?: string };
  /** A failure that is not about one field. */
  formError?: string;
};

/**
 * Mandatory change after a temporary password (the only thing the user can do until it
 * is done), or a voluntary one with `back`.
 */
export function PasswordChangeTemplate({
  texts,
  account,
  action,
  signOut,
  back,
  errors = {},
  formError,
  ...layout
}: PasswordChangeTemplateProps) {
  return (
    <AuthLayout {...layout}>
      <PageHeader title={texts.title} subtitle={texts.lead} />
      <p className={styles.account}>
        {texts.account} <b>{account}</b>
      </p>
      <form action={action} className={styles.form}>
        {/* Password managers need the account next to the new password (Chromium asks for it). */}
        <input type="text" autoComplete="username" value={account} readOnly hidden />
        {formError !== undefined && (
          <InlineAlert tone="danger" role="alert">
            {formError}
          </InlineAlert>
        )}
        <Field label={texts.current} error={errors.current}>
          {(p) => <Input {...p} type="password" name="current" autoComplete="current-password" required />}
        </Field>
        <Field label={texts.next} help={texts.rules} error={errors.next}>
          {(p) => <Input {...p} type="password" name="next" autoComplete="new-password" required />}
        </Field>
        <Field label={texts.confirm} error={errors.confirm}>
          {(p) => <Input {...p} type="password" name="confirm" autoComplete="new-password" required />}
        </Field>
        <SubmitButton pendingLabel={texts.submitting} className={styles.submit}>
          {texts.submit}
        </SubmitButton>
      </form>
      <div className={styles.signOut}>
        {back && (
          <Button variant="ink" href={back.href} icon="chevron-left">
            {back.label}
          </Button>
        )}
        <form action={signOut}>
          <Button type="submit" variant="ink" icon="logout">
            {texts.signOut}
          </Button>
        </form>
      </div>
    </AuthLayout>
  );
}
