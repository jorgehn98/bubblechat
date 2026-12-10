"use server";

/**
 * The gallery's stand-in for a tool template's action that keeps state (`useActionState`): it answers with
 * a copy of the state it got, so a submit changes nothing on the page. A copy, not the same object: a panel
 * that hid its last answer (another tool chosen) shows it again after a run. Development only, like `noop`.
 */
export async function keepState<S>(previous: S, _formData: FormData): Promise<S> {
  if (process.env.NODE_ENV === "production") throw new Error("The UI gallery is development-only");
  return typeof previous === "object" && previous !== null ? { ...previous } : previous;
}
