import type { NextRequest } from "next/server";

import { exportSubject } from "@/crosscut/privacy";
import { InvalidInputError } from "@/platform/domain";

import { requireAdmin } from "../../_auth/access";
import { readSelection } from "../_ids";

/** What a request of up to 400 ids weighs, with room to spare: a bigger body is not this form's. */
const MAX_BODY_BYTES = 64 * 1024;

const refuse = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The JSON of everything stored about the leads and conversations the admin ticked, as a download. A POST
 * with the ids in its body, so they never sit in a URL (history, logs, referrers). Admin only: another
 * kind of user gets the 404 of a page that does not exist. The panel is one origin, so a request the
 * browser says comes from another site, or even the same registrable domain, is refused before anything is read or
 * audited, as the contacts export does; no header at all (curl, an old browser) is allowed. The file is
 * built for this response and stored nowhere. The body must declare its length (411) and stay within 64 KB (413).
 */
export async function POST(request: NextRequest): Promise<Response> {
  const { scope } = await requireAdmin({ routeHandler: true });
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site" || site === "same-site") return refuse(403);
  // A form post always says how long it is: one that does not is refused, and one that says too much is not read.
  const length = request.headers.get("content-length");
  if (length === null) return refuse(411);
  if (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES) return refuse(413);
  const selection = await request.formData().then(readSelection, () => null);
  if (selection === null) return refuse(400);

  let body: string;
  try {
    body = JSON.stringify(await exportSubject(scope, selection), null, 2);
  } catch (error) {
    if (error instanceof InvalidInputError) return refuse(400);
    throw error;
  }
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="privacy-export-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
