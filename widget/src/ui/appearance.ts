import { useEffect, useState } from "preact/hooks";
import type { ThemeMode } from "../api/types";

// The conditions of the widget.css media query where the panel takes the screen.
const FULL_SCREEN_QUERIES = ["(width < 480px)", "(max-height: 480px)"];

const isFullScreen = (): boolean => FULL_SCREEN_QUERIES.some((query) => matchMedia(query).matches);

/** True where the panel covers the page, so it must behave as a modal dialog. */
export function useFullScreen(): boolean {
  const [full, setFull] = useState(isFullScreen);
  useEffect(() => {
    const lists = FULL_SCREEN_QUERIES.map((query) => matchMedia(query));
    const update = () => setFull(isFullScreen());
    update();
    for (const list of lists) list.addEventListener("change", update);
    return () => {
      for (const list of lists) list.removeEventListener("change", update);
    };
  }, []);
  return full;
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** `auto` follows the visitor's system and its changes; otherwise fixed. */
export function useColorScheme(mode: ThemeMode): "light" | "dark" {
  // Read synchronously so an `auto` widget on a dark system never paints light first.
  const [systemDark, setSystemDark] = useState(
    () => mode === "auto" && typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches,
  );

  useEffect(() => {
    if (mode !== "auto" || typeof matchMedia !== "function") return undefined;
    const query = matchMedia(DARK_QUERY);
    const sync = () => setSystemDark(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [mode]);

  return mode === "dark" || (mode === "auto" && systemDark) ? "dark" : "light";
}

/** The coat, only as a 6-digit hex: it goes straight into an inline style. */
export const coatAccent = (accent: string): string | undefined =>
  /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : undefined;

// `https://bank.example@evil.co` reads as bank.example but goes to evil.co.
const hasCredentials = (url: URL) => url.username !== "" || url.password !== "";

/** Links shown to the visitor: absolute https only, without credentials. */
export function httpsUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !hasCredentials(url) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Logo and avatar: https, or served by the instance itself (relative paths included). */
export function imageUrl(value: string | undefined, apiOrigin: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, apiOrigin);
    return (url.protocol === "https:" || url.origin === apiOrigin) && !hasCredentials(url) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
