"use client";

import { useLocale } from "@/app/_chrome/locale-context";
import { ErrorScreen } from "@/app/_chrome/ErrorScreen";
import { errorPage } from "@/platform/i18n/error-page";

/**
 * Every page's error boundary (the panel's and /source's): inside the root layout, so it
 * keeps the theme and the locale. `retry` fetches the segment again from the server,
 * which is what helps when the server failed; `reset` would only re-render the same result.
 */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen texts={errorPage[useLocale()]} error={error} retry={retry} />;
}