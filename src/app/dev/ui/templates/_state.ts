// `?state=` helpers shared by every template page of the gallery.
import type { GalleryContext } from "../_context";

/**
 * A gallery URL (this page or `path`) that keeps lang/theme/accent and sets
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

/** The current `?state=`, or the first allowed one. */
export function pickState<S extends string>(ctx: GalleryContext, states: readonly S[]): S {
  const value = ctx.param("state");
  return states.find((s) => s === value) ?? states[0]!;
}
