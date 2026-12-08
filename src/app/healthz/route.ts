import { ping } from "@/platform/db";
import { workerHealth } from "@/platform/jobs";

export const dynamic = "force-dynamic";

/** Liveness for the container: the database answers and the worker beat in the last 3 minutes. */
export async function GET(): Promise<Response> {
  const [database, worker] = await Promise.all([ping(), workerHealth()]);
  const headers = { "Cache-Control": "no-store" };
  if (database && worker === "ok") return Response.json({ status: "ok" }, { headers });
  return Response.json(
    { status: "error", checks: { database: database ? "ok" : "fail", worker } },
    { status: 503, headers },
  );
}