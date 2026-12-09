import { InvalidInputError } from "@/platform/domain";
import { OutboundError, validateTargetUrl } from "@/platform/outbound";

/** Runs a check and keeps its field errors instead of throwing them, so one save reports every field that is wrong. */
export function attempt<T>(errors: Record<string, string>, check: () => T): T | undefined {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof InvalidInputError)) throw error;
    Object.assign(errors, error.fields);
    return undefined;
  }
}

/** The URL as it is stored (already normalized), or the `url` field error the editors show. */
export function checkUrl(url: string, hosts: readonly string[]): string {
  try {
    return validateTargetUrl(url, hosts).href;
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    throw new InvalidInputError({ url: error.code === "blocked_address" ? "blocked_address" : "invalid" });
  }
}

/** Scheme, host and port: what a secret is tied to (TOL-D6). */
export const originOf = (url: string) => new URL(url).origin;