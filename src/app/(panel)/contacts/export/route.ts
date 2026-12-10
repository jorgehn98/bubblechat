import type { NextRequest } from "next/server";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { exportCsv } from "@/cores/leads";

import { requireScope } from "../../_auth/access";
import { filtersOf, readQuery } from "../_query";

/**
 * The CSV of what the contacts list shows with the same filters. A GET the list submits as a form (a
 * link could be prefetched, and this is personal data). Whoever can list a lead can export it and no
 * one else: the core scopes the query, and a bot the scope cannot see is a 404 as on every other screen.
 * The panel is one origin, so a request the browser says comes from another site (or even the same
 * registrable domain) is refused: a page there must not be able to make the admin's browser export.
 * No header at all (curl, an old browser) is allowed, as nothing can be asked of them; the session
 * cookie is SameSite=Lax, which does send it on a cross-site top-level GET, so this check is what stops those.
 * The rows are written as they are read, so a large export never sits in memory.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const { scope } = await requireScope();
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  const query = readQuery(Object.fromEntries(request.nextUrl.searchParams), scope.kind);
  // Unknown and another client's bot answer the same.
  if (query.bot !== undefined && (await getBot(scope, query.bot)) === null) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const locale = await getLocale();
  const { chunks, truncated } = await exportCsv(scope, filtersOf(query), { locale });
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(next.value));
    },
    // The download was cancelled: no more batches are read.
    async cancel() {
      await chunks.return();
    },
  });
  // A cut export says so where a download shows it, in its name, and where a script reads it, in a header.
  const name = `contacts-${new Date().toISOString().slice(0, 10)}${truncated ? "-truncated" : ""}`;
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(truncated ? { "X-Export-Truncated": "1" } : {}),
    },
  });
}
