import { safeErrorCode } from "@/platform/db";
import { countRecentErrors } from "@/platform/events";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

export type RecentErrors = Awaited<ReturnType<typeof countRecentErrors>>;

/**
 * The errors of the last 24 hours, for the admin's home, or null when they could not be counted: the notice is
 * a courtesy, so a failed read hides it (and logs its code) instead of breaking the page. `count` is the seam
 * of the test.
 */
export async function recentErrors(count: typeof countRecentErrors = countRecentErrors): Promise<RecentErrors | null> {
  try {
    return await count();
  } catch (error) {
    console.error(`Counting recent errors failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/** The notice's sentence: "N errores en las últimas 24 h", or "Más de N" when the count stopped at its cap. */
export function recentErrorsText(locale: Locale, texts: Messages["activity"]["finding"], errors: RecentErrors): string {
  return errors.more
    ? fill(texts.more, { count: new Intl.NumberFormat(locale).format(errors.count) })
    : plural(locale, texts.errors, errors.count);
}