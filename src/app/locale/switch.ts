import { isLocale, LOCALE_COOKIE } from "@/platform/i18n";
import { safeNextPath } from "@/app/_security/paths";

/** One year, like the theme cookies. */
const MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The response of a language switch link: back to `next` (a path on this origin, or the
 * start) and, for a supported locale, the cookie that resolveLocale reads first. A request
 * another site started (`Sec-Fetch-Site: cross-site`) is sent on without the cookie, so no
 * page elsewhere can change the panel's language.
 */
export function localeSwitch(
  to: string | null,
  next: string | null,
  { https, site }: { https: boolean; site: string | null },
): { location: string; cookie?: { name: string; value: string; options: { path: string; maxAge: number; sameSite: "lax"; httpOnly: true; secure: boolean } } } {
  const location = (next === null ? null : safeNextPath(next)) ?? "/";
  if (to === null || !isLocale(to) || site === "cross-site") return { location };
  return {
    location,
    cookie: { name: LOCALE_COOKIE, value: to, options: { path: "/", maxAge: MAX_AGE, sameSite: "lax", httpOnly: true, secure: https } },
  };
}