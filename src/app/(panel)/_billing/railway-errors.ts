import type { Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";

import { own } from "./format";

/** The sentence of a Railway failure code (`connection.errorCode`, or a command's); an unknown one is said generically. */
export function railwayErrorText(m: Messages, code: string): string {
  const errors = m.railwaySettings.errors;
  const http = /^http_(\d{3})$/.exec(code)?.[1];
  if (http === "401" || http === "403") return errors.graphql_unauthorized;
  if (http !== undefined) return fill(errors.http, { status: http });
  return own(errors, code) ?? errors.unknown;
}
