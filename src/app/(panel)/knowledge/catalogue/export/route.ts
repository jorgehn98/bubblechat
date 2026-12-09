import { exportCsv } from "@/cores/catalogue";
import { getLocale } from "@/app/_chrome/chrome";
import { isUuid } from "@/platform/domain";

import { requireScope } from "../../../_auth/access";
import { csvDownloadHeaders, delimiterFor } from "../_export";

/** `GET /knowledge/catalogue/export?bot=<id>`: the bot's catalogue as a CSV download, for who can see the bot. */
export async function GET(request: Request): Promise<Response> {
  const { scope } = await requireScope();
  const bot = new URL(request.url).searchParams.get("bot");
  if (!isUuid(bot)) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const file = await exportCsv(scope, bot, { delimiter: delimiterFor(await getLocale()) });
  if (file === null) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(file.csv, { headers: csvDownloadHeaders(file.filename) });
}
