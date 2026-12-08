import { redirect } from "next/navigation";

import { authChrome, getLocale } from "@/app/_chrome/chrome";
import { dictionary } from "@/platform/i18n";

import { currentScope } from "../_auth/access";
import { signOutAction } from "../_auth/actions";
import { changePasswordAction } from "./actions";
import { PasswordScreen } from "./PasswordScreen";

/** Mandatory after a temporary password; voluntary, from the user menu, for everyone else. */
export default async function ChangePasswordPage() {
  const result = await currentScope();
  if (result.status === "anonymous") redirect("/login?next=%2Fchange-password");
  if (result.status === "denied") redirect("/login?denied=1");
  const required = result.status === "password-change-required";
  const [chrome, locale] = await Promise.all([authChrome("/change-password"), getLocale()]);
  const m = dictionary(locale);
  const p = m.password;
  const mode = required ? p.required : p.voluntary;

  return (
    <PasswordScreen
      {...chrome}
      texts={{
        title: mode.title,
        lead: mode.lead,
        account: p.account,
        current: mode.current,
        next: p.next,
        rules: p.rules,
        confirm: p.confirm,
        submit: mode.submit,
        submitting: p.submitting,
        signOut: mode.signOut,
      }}
      account={result.account.email}
      action={changePasswordAction}
      signOut={signOutAction}
      back={required ? undefined : { href: "/", label: p.back }}
    />
  );
}