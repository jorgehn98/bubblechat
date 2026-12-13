import type { AlertDetailTemplateProps } from "@/ui/templates/activity/AlertDetailTemplate";

/** The alerts in Activity: the way back from a detail, and where deleting one lands, its row now saying it was deleted. */
export const ALERTS_HREF = "/activity?core=alerts";

/**
 * How the detail shows an alert's execution URL. Only http and https become a link, and with the host it really
 * goes to: `https://n8n.example.com@evil.example/` reads as n8n but goes to evil.example. The core already refuses
 * other schemes; this does not rely on it, because the link is what a click follows.
 */
export function executionLink(url: string | null): AlertDetailTemplateProps["url"] {
  if (url === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { text: url };
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.host === "") return { text: url };
  return { href: parsed.href, host: parsed.host };
}