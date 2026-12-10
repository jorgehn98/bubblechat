"use server";

import { requireScope } from "../_auth/access";

// The redirect requireScope throws is caught and the action goes on.
export async function swallowedAction(): Promise<string> {
  try {
    await requireScope();
  } catch {
    // ignored
  }
  return "done";
}
