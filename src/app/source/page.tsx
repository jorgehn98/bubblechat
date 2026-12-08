import { cookies, headers } from "next/headers";

import { sourceUrl } from "@/cores/instance";
import { LOCALE_COOKIE, resolveLocale, t } from "@/platform/i18n";

// AGPL-3.0 §13: users of the service can reach its source. Styled with the panel kit later.
export default async function SourcePage() {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale({
    cookie: cookieStore.get(LOCALE_COOKIE)?.value,
    acceptLanguage: headerStore.get("accept-language") ?? undefined,
  });
  const url = await sourceUrl();
  return (
    <main lang={locale}>
      <h1>{t(locale, "source.title")}</h1>
      <p>{t(locale, "source.version", { version: process.env.BUBBLECHAT_VERSION ?? "?" })}</p>
      <p>
        {t(locale, "source.description")} <a href={url}>{url}</a>
      </p>
    </main>
  );
}