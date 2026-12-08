import { redirect } from "next/navigation";

import { authChrome, getLocale } from "@/app/_chrome/chrome";
import { safeNextPath } from "@/app/_security/paths";
import { dictionary } from "@/platform/i18n";

import { currentScope } from "../_auth/access";
import { first, type SearchParams } from "../_params";
import { signInAction } from "./actions";
import { LoginScreen } from "./LoginScreen";

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const [params, result] = await Promise.all([searchParams, currentScope()]);
  if (result.status === "ok") redirect("/");
  if (result.status === "password-change-required") redirect("/change-password");

  const nextParam = first(params.next);
  const next = nextParam === undefined ? null : safeNextPath(nextParam);
  // A denied session stays on this page with the notice: redirecting it anywhere would loop.
  const denied = result.status === "denied" || first(params.denied) === "1";
  const query = new URLSearchParams({ ...(next === null ? {} : { next }), ...(denied ? { denied: "1" } : {}) }).toString();
  const [chrome, locale] = await Promise.all([authChrome(query ? `/login?${query}` : "/login"), getLocale()]);
  const m = dictionary(locale);

  return (
    <LoginScreen
      {...chrome}
      texts={m.login.texts}
      failure={{ error: m.login.error, limited: m.login.limited }}
      denied={denied ? m.login.denied : undefined}
      action={signInAction.bind(null, next)}
    />
  );
}