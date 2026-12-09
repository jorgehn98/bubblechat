import { getLocale } from "@/app/_chrome/chrome";
import { exportCsv } from "@/cores/catalogue";
import { ConflictError, isUuid } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { csvDownloadHeaders, delimiterFor } from "../_export";
import { catalogueHref, withNotice } from "../_query";

const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });

/** `GET /knowledge/catalogue/export?bot=<id>`: the bot's catalogue as a CSV download, for who can see the bot. */
export async function GET(request: Request): Promise<Response> {
  const { scope } = await requireScope();
  const bot = new URL(request.url).searchParams.get("bot");
  if (!isUuid(bot)) return missing();
  try {
    const file = await exportCsv(scope, bot, { delimiter: delimiterFor(await getLocale()) });
    if (file === null) return missing();
    return new Response(file.csv, { headers: csvDownloadHeaders(file.filename) });
  } catch (error) {
    // Before the first import there are no columns to write: back to the page, which says so (a relative Location).
    if (error instanceof ConflictError && error.code === "no_columns") {
      return new Response(null, { status: 303, headers: { "Cache-Control": "no-store", Location: withNotice(catalogueHref({ bot }), { problem: error.code }) } });
    }
    throw error;
  }
}
