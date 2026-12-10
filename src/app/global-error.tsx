"use client";

import { ErrorScreen } from "@/app/_chrome/ErrorScreen";
import { errorPage } from "@/platform/i18n/error-page";
import { defaultLocale } from "@/platform/i18n/locale";

import "@/styles/fonts.css";
import "@/styles/tokens.css";
import "@/styles/base.css";

/**
 * Replaces the root layout when the layout itself fails. It has none of the layout's
 * styles, theme or locale: it brings the stylesheets as files (Next's built-in page inlines
 * a <style> that the CSP blocks) and speaks the default locale, in the light theme.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const texts = errorPage[defaultLocale];
  return (
    <html lang={defaultLocale}>
      <body>
        <title>{texts.title}</title>
        <ErrorScreen texts={texts} error={error} retry={retry} />
      </body>
    </html>
  );
}