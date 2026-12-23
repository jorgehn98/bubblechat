import type { PanelCaller } from "@/cores/agent";
import { getScope } from "@/cores/access";
import { authorizeOrigin, getAppearance } from "@/cores/appearances";
import { getEnv } from "@/platform/config/env";

/**
 * The panel's own origin is never an allowed widget origin. A request from it is the «Probar» view of the
 * panel, and it is served only to a signed-in user who may see the appearance (decision 0019).
 */
const panelOrigin = (): string => new URL(getEnv().BUBBLECHAT_PUBLIC_URL).origin;

/**
 * The origin a widget request comes from: its `Origin` header or, when it has none, the panel's own for a
 * request the browser marks as same-origin (a browser sends no `Origin` on a same-origin GET). Browsers set
 * `Sec-Fetch-Site` themselves and no page can change it, so the panel's `Origin` on a request the browser
 * does not mark as same-origin is refused like a missing one. Null when the origin cannot be told.
 */
export function requestOrigin(request: Request): string | null {
  const origin = request.headers.get("origin") || null;
  const site = request.headers.get("sec-fetch-site");
  if (origin === null) return site === "same-origin" ? panelOrigin() : null;
  if (origin === panelOrigin() && site !== null && site !== "same-origin") return null;
  return origin;
}

/**
 * For a request from the panel's origin, the signed-in caller (`scope: null` without a valid panel session);
 * null for any other origin. The session cookie is SameSite=Lax and another site's request never carries the
 * panel's `Origin`, so no other site can reach the panel path with the user's cookie.
 */
export async function panelCaller(request: Request, origin: string): Promise<PanelCaller | null> {
  if (origin !== panelOrigin()) return null;
  const result = await getScope(request.headers, { renew: true });
  return { scope: result.status === "ok" ? result.scope : null };
}

export interface Grant {
  appearanceId: string;
  clientId: string;
  botId: string;
  /** The session it opens is a test conversation of the panel (CNV-D18). */
  test: boolean;
}

/**
 * Who may use an appearance from this origin: a site the appearance authorizes (APP-D3), or the panel's origin
 * with a signed-in user who may see that appearance in the panel. Every refusal is the same null: an appearance
 * of another client is answered like an unknown one.
 */
export async function grantAppearance(request: Request, origin: string, appearanceId: string): Promise<Grant | null> {
  const panel = await panelCaller(request, origin);
  if (panel === null) {
    const granted = await authorizeOrigin(appearanceId, origin);
    return granted && { ...granted, test: false };
  }
  if (panel.scope === null) return null;
  const appearance = await getAppearance(panel.scope, appearanceId);
  return appearance && { appearanceId: appearance.id, clientId: appearance.clientId, botId: appearance.botId, test: true };
}