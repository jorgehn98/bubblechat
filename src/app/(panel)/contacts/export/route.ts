import type { NextRequest } from "next/server";

import { getLocale } from "@/app/_chrome/chrome";
import { exportCsv } from "@/cores/leads";

import { requireScope } from "../../_auth/access";
import { filtersOf, readQuery } from "../_query";

/**
 * The CSV of what the contacts list shows with the same filters. A GET the list submits as a form (a
 * link could be prefetched, and this is personal data). Whoever can list a lead can export it and no
 * one else: the core scopes the query, so a client user naming another client's bot gets no rows.
 */
export async function GET(request: NextRequest): Promise<Response> {
  const { scope } = await requireScope();
  const locale = await getLocale();
  const query = readQuery(Object.fromEntries(request.nextUrl.searchParams), scope.kind);
  const { csv, truncated } = await exportCsv(scope, filtersOf(query), { locale });
  // A cut export says so where a download shows it, in its name, and where a script reads it, in a header.
  const name = `contacts-${new Date().toISOString().slice(0, 10)}${truncated ? "-truncated" : ""}`;
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(truncated ? { "X-Export-Truncated": "1" } : {}),
    },
  });
}
