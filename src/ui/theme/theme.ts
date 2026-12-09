export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/** What the person chose. */
export const THEME_COOKIE = "bc-theme";
/** What the client last resolved "system" to, so the server can paint it first. */
export const THEME_RESOLVED_COOKIE = "bc-theme-resolved";
const THEME_COOKIE_ATTRIBUTES = "Path=/; Max-Age=31536000; SameSite=Lax";
/** DESIGN.md §2: the client enters in light by default. */
export const DEFAULT_THEME_PREFERENCE: ThemePreference = "light";

/** The `document.cookie` string of a theme cookie. `secure` when the public URL is https, so the cookie never travels over http. */
export function themeCookie(name: string, value: string, { secure }: { secure: boolean }): string {
  return `${name}=${value}; ${THEME_COOKIE_ATTRIBUTES}${secure ? "; Secure" : ""}`;
}

export function parseThemePreference(value: unknown): ThemePreference | null {
  return value === "light" || value === "dark" || value === "system" ? value : null;
}

export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (preference === "system") return prefersDark ? "dark" : "light";
  return preference;
}

/**
 * Theme for the first server paint, from the request cookies. Cookie values are
 * untrusted: anything unknown falls back to the default. With "system" the
 * server cannot see the OS setting, so it uses the last value the client resolved.
 */
export function themeFromCookies(get: (name: string) => string | undefined): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
} {
  const preference = parseThemePreference(get(THEME_COOKIE)) ?? DEFAULT_THEME_PREFERENCE;
  const resolved = preference === "system" ? (get(THEME_RESOLVED_COOKIE) === "dark" ? "dark" : "light") : preference;
  return { preference, resolved };
}
