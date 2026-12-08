"use client";

import { createContext, use, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { resolveTheme, THEME_COOKIE, THEME_COOKIE_ATTRIBUTES, THEME_RESOLVED_COOKIE } from "./theme";
import type { ResolvedTheme, ThemePreference } from "./theme";

type ThemeState = {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeState | null>(null);

type ThemeControllerProps = {
  /** From `themeFromCookies` on the server. */
  preference: ThemePreference;
  resolved: ResolvedTheme;
  children: ReactNode;
};

/**
 * Applies the theme to `<html data-theme>`, follows the OS while the
 * preference is "system", and remembers both values in cookies so the next
 * server render paints the right theme first.
 */
export function ThemeController({ preference: initial, resolved: initialResolved, children }: ThemeControllerProps) {
  const [preference, setPreference] = useState(initial);
  const [resolved, setResolved] = useState(initialResolved);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const next = resolveTheme(preference, media.matches);
      setResolved(next);
      document.documentElement.dataset.theme = next;
      writeCookie(THEME_COOKIE, preference);
      writeCookie(THEME_RESOLVED_COOKIE, next);
    };
    apply();
    if (preference !== "system") return;
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [preference]);

  return <ThemeContext value={{ preference, resolved, setPreference }}>{children}</ThemeContext>;
}

function writeCookie(name: string, value: string) {
  // oxlint-disable-next-line unicorn/no-document-cookie -- a non-sensitive UI preference; cookieStore is not in Safari/Firefox.
  document.cookie = `${name}=${value}; ${THEME_COOKIE_ATTRIBUTES}`;
}

export function useTheme(): ThemeState {
  const state = use(ThemeContext);
  if (!state) throw new Error("useTheme needs a <ThemeController> above it");
  return state;
}
