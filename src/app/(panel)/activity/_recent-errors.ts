import { safeErrorCode } from "@/platform/db";
import { assertAdmin, type AdminScope } from "@/platform/domain";
import { countRecentErrors } from "@/platform/events";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { activityHref } from "./_query";

const DAY_MS = 86_400_000;

export type RecentErrors = Awaited<ReturnType<typeof countRecentErrors>>;

/**
 * The errors of the last 24 hours, for the admin's home, or null when they could not be counted: the notice is
 * a courtesy, so a failed read hides it (and logs its code) instead of breaking the page. `count` is the seam
 * of the test. A client scope is ForbiddenError, which is not swallowed.
 */
export async function recentErrors(
  scope: AdminScope,
  count: typeof countRecentErrors = countRecentErrors,
): Promise<RecentErrors | null> {
  // The events are the admin's: a client scope forced through the type is refused here too.
  assertAdmin(scope);
  try {
    return await count();
  } catch (error) {
    console.error(`Counting recent errors failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/**
 * Where the notice leads: the error events from the UTC day of 24 hours ago, since the activity filters by whole days.
 * The list holds every error the notice counted, and may hold some older ones of that first day.
 */
export function recentErrorsHref(now: Date = new Date()): string {
  return activityHref({ tab: "events", level: "error", from: new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10) });
}

/** The notice's sentence: "N errores en las últimas 24 h", or "Más de N" when the count stopped at its cap. */
export function recentErrorsText(locale: Locale, texts: Messages["activity"]["finding"], errors: RecentErrors): string {
  return errors.more
    ? fill(texts.more, { count: new Intl.NumberFormat(locale).format(errors.count) })
    : plural(locale, texts.errors, errors.count);
}