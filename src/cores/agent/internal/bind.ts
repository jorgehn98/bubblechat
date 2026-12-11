import { authorizeOrigin, getAppearance } from "@/cores/appearances";
import { authenticate, type SessionInfo } from "@/cores/conversations";
import type { Scope } from "@/platform/domain";

/** A session whose token is valid and whose request `Origin` the session's own appearance authorizes. */
export type BoundSession = SessionInfo;

/**
 * A request from the panel's own origin (the «Probar» view): the signed-in user's scope, or null when the
 * request carries no valid panel session. The composition layer decides what the panel's origin is.
 */
export interface PanelCaller {
  scope: Scope | null;
}

/**
 * Opens the session of a token for a request from `origin`, or null. This is the check CNV-D2 asks of
 * every route that only has the token: the origin must be authorized by the appearance the session was
 * opened for, and that appearance must still belong to the session's bot and client. Every failure
 * (unknown or expired token, foreign or denied origin, appearance moved to another bot) gets the same
 * null, so a caller cannot tell them apart.
 *
 * A test session (CNV-D18) is bound only from the panel (`panel`), by a user who may still see its
 * appearance; a site's session never is, even if a site's origin and the panel's were the same. So a test
 * token is worthless on any site that embeds the appearance, and a visitor's token is worthless in the panel.
 */
export async function bindSession(input: { token: string; origin: string; panel?: PanelCaller | null }): Promise<BoundSession | null> {
  const session = await authenticate({ token: input.token });
  if (session === null) return null;
  const panel = input.panel ?? null;
  if (session.test !== (panel !== null)) return null;
  const granted =
    panel === null
      ? await authorizeOrigin(session.appearanceId, input.origin)
      : panel.scope === null
        ? null
        : await getAppearance(panel.scope, session.appearanceId);
  if (granted === null || granted.botId !== session.botId || granted.clientId !== session.clientId) return null;
  return session;
}