import type { ClientUser } from "@/cores/access";

export type UserStatus = "temporary" | "active" | "disabled";
export type UserRow = { id: string; name: string; email: string; status: UserStatus };

export const USER_TONE = { temporary: "warn", active: "ok", disabled: "neutral" } as const;

/** A deactivated user shows as such even if a temporary password is pending. */
export function userStatus(user: Pick<ClientUser, "disabled" | "mustChangePassword">): UserStatus {
  if (user.disabled) return "disabled";
  return user.mustChangePassword ? "temporary" : "active";
}