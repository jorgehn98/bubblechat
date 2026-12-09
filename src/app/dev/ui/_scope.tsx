"use client";

import type { ReactNode } from "react";

import { accentStyle } from "@/ui/brand/accent";
import { useTheme } from "@/ui/theme/ThemeController";

/**
 * The gallery's themed scope. The root layout belongs to the panel (T03), so
 * the gallery cannot put `data-theme` on `<html>` on the server: this
 * wrapper carries it for the first paint and follows the ThemeController
 * afterwards (which also sets it on `<html>`).
 */
export function ThemeScope({
  accent,
  lang,
  className,
  tablet,
  children,
}: {
  accent: string;
  lang: string;
  className?: string;
  /** The tablet proposal (T61): its rules only apply under `data-bc-tablet`, which the panel never sets. */
  tablet: boolean;
  children: ReactNode;
}) {
  const { resolved } = useTheme();
  return (
    <div
      className={className}
      lang={lang}
      data-theme={resolved}
      data-bc-accent=""
      data-bc-tablet={tablet ? "" : undefined}
      style={accentStyle(accent)}
    >
      {children}
    </div>
  );
}
