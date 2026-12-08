import { useEffect, useState } from "preact/hooks";
import type { ThemeMode } from "../api/types";

/** `auto` follows the visitor's system and its changes; otherwise fixed. */
export function useColorScheme(mode: ThemeMode): "light" | "dark" {
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    if (mode !== "auto" || typeof matchMedia !== "function") return undefined;
    const query = matchMedia("(prefers-color-scheme: dark)");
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

/** Links shown to the visitor: absolute https only. */
export function httpsUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Logo and avatar: https, or served by the instance itself (relative paths included). */
export function imageUrl(value: string | undefined, apiOrigin: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, apiOrigin);
    return url.protocol === "https:" || url.origin === apiOrigin ? url.href : undefined;
  } catch {
    return undefined;
  }
}
