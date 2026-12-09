import { logoHeaders } from "../branding/logo/headers";

/**
 * Headers of an appearance image: the logo's (the stored type, nosniff, sandboxed, and immutable
 * only for the URL of the current version), plus `Cross-Origin-Resource-Policy: cross-origin`
 * because the widget shows the image on the client's own site, not on this origin.
 */
export function appearanceImageHeaders(type: string, currentVersion: boolean): Record<string, string> {
  return { ...logoHeaders(type, currentVersion), "Cross-Origin-Resource-Policy": "cross-origin" };
}
