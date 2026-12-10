import { cookies, headers } from "next/headers";
import { cache } from "react";

import { panelBranding } from "@/cores/instance";
import { dictionary, LOCALE_COOKIE, locales, resolveLocale, type Locale } from "@/platform/i18n";
import { parseHexColor } from "@/ui/brand/accent";
import type { AuthLayoutProps } from "@/ui/templates/auth/AuthLayout";

/** The panel locale of this request: the locale cookie, then Accept-Language. */
export const getLocale = cache(async (): Promise<Locale> => {
  const [cookieStore, headerStore] = await Promise.all([cookies(), headers()]);
  return resolveLocale({
    cookie: cookieStore.get(LOCALE_COOKIE)?.value,
    acceptLanguage: headerStore.get("accept-language") ?? undefined,
  });
});

export type Brand = AuthLayoutProps["brand"];

/** Instance white label for the shell and the auth pages. The accent passes parseHexColor before any style sees it. */
export const getBrand = cache(async (): Promise<Brand> => {
  const branding = await panelBranding();
  const accent = parseHexColor(branding.accent);
  return {
    name: branding.name,
    ...(accent ? { accent } : {}),
    ...(branding.logoVersion ? { logoUrl: `/branding/logo?v=${encodeURIComponent(branding.logoVersion)}` } : {}),
  };
});

/** Links of the language switch: each one sets the cookie (/locale) and comes back to `path`. */
export function localeOptions(locale: Locale, path: string) {
  const names = dictionary(locale).common.languages;
  return locales.map((to) => ({
    locale: to,
    label: names[to],
    href: `/locale?${new URLSearchParams({ to, next: path })}`,
  }));
}

/** Everything AuthLayout needs around a screen outside the shell (login, password change, source, 404). */
export async function authChrome(path: string): Promise<Omit<AuthLayoutProps, "children">> {
  const [locale, brand] = await Promise.all([getLocale(), getBrand()]);
  const m = dictionary(locale);
  return {
    brand,
    theme: { legend: m.common.theme, labels: m.common.themes },
    locale: { label: m.common.language, value: locale, options: localeOptions(locale, path) },
    source: { href: "/source", label: m.common.source },
  };
}