"use server";

/**
 * The gallery's stand-in for every mutation (templates take Server Functions
 * only). It does nothing; the gallery is a 404 in production, and so is this.
 */
export async function noop(_formData: FormData): Promise<void> {
  if (process.env.NODE_ENV === "production") throw new Error("The UI gallery is development-only");
}
