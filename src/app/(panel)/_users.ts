import type { ClientUser } from "@/cores/access";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

export type UserStatus = "temporary" | "active" | "disabled";
export type UserRow = { id: string; name: string; email: string; status: UserStatus };

export const USER_TONE = { temporary: "warn", active: "ok", disabled: "neutral" } as const;

/** A deactivated user shows as such even if a temporary password is pending. */
export function userStatus(user: Pick<ClientUser, "disabled" | "mustChangePassword">): UserStatus {
  if (user.disabled) return "disabled";
  return user.mustChangePassword ? "temporary" : "active";
}

/**
 * The users list's meta: "3 users", or "Showing 100 of 240" when the list stops at its
 * page size (the client pages list up to 100 users, without pagination yet).
 */
export function shownOf(locale: Locale, c: Messages["clients"], shown: number, total: number): string {
  if (shown >= total) return plural(locale, c.users, total);
  const number = new Intl.NumberFormat(locale);
  return fill(c.showing, { count: number.format(shown), total: number.format(total) });
}
