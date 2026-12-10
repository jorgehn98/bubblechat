import { headers } from "next/headers";

import { NONCE_HEADER } from "./csp";

/**
 * Nonce the proxy issued for this request, for any inline <script> or <style> a page adds.
 * Undefined on routes the proxy skips. Calling it makes the route render dynamically, which
 * a per-request nonce requires.
 */
export async function getNonce(): Promise<string | undefined> {
  return (await headers()).get(NONCE_HEADER) ?? undefined;
}