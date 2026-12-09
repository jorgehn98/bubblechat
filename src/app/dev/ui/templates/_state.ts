// `?state=` helpers shared by every template page of the gallery.
import type { GalleryContext } from "../_context";

/**
 * A gallery URL (this page or `path`) that keeps lang/theme/accent/tablet and sets
 * `?state=`; no state means the page's default one.
 */
export function stateHref(
  ctx: GalleryContext,
  state: string | undefined,
  path?: string,
  changes: Parameters<GalleryContext["href"]>[0] = {},
): string {
  return ctx.href({ ...changes, state }, path);
}

/** The gallery's own parameters, for a GET form (a filter) to carry them through its submit. */
export function keptParams(ctx: GalleryContext): Record<string, string> {
  return Object.fromEntries(
    (["lang", "theme", "accent", "tablet"] as const).flatMap((key) => {
      const value = ctx.param(key);
      return value ? [[key, value]] : [];
    }),
  );
}

/** The current `?state=`, or the first allowed one. */
export function pickState<S extends string>(ctx: GalleryContext, states: readonly S[]): S {
  const value = ctx.param("state");
  return states.find((s) => s === value) ?? states[0]!;
}
