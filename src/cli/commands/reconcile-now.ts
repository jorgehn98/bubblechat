import { fetchFxRates } from "@/cores/billing";
import { syncRailway } from "@/cores/infra";
import { daysToReconcile, reconcilableClients, reconcileClientDay } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { InvalidInputError, isUuid } from "@/platform/domain";

import { defineCommand, print } from "../_command";

/** Every client and day asked for; one that fails does not stop the rest. */
async function openRouter(clientId: string | undefined, days: string[]): Promise<boolean> {
  const clients = clientId === undefined ? await reconcilableClients() : [clientId];
  const counts = { ok: 0, skipped: 0, failed: 0 };
  for (const client of clients) {
    for (const day of days) {
      const result = await reconcileClientDay(client, day).catch((error: unknown) => ({ status: "failed" as const, code: safeErrorCode(error) }));
      counts[result.status]++;
      if (result.status === "skipped") print(`openrouter: client=${client} day=${day} skipped code=${result.code}`);
      if (result.status === "failed") console.error(`openrouter: client=${client} day=${day} failed code=${result.code}`);
    }
  }
  print(`openrouter: clients=${clients.length} days=${days.join(",")} ok=${counts.ok} skipped=${counts.skipped} failed=${counts.failed}`);
  return counts.failed === 0;
}

async function railway(): Promise<boolean> {
  const { days, failed } = await syncRailway();
  if (failed === undefined) print(`railway: days=${days}`);
  else console.error(`railway: days=${days} failed code=${failed}`);
  return failed === undefined;
}

async function ecb(): Promise<boolean> {
  const result = await fetchFxRates();
  if ("code" in result) console.error(`ecb: failed code=${result.code}`);
  else print(`ecb: inserted=${result.inserted}`);
  return !("code" in result);
}

/**
 * The OpenRouter reconciliation, the Railway sync and the ECB rates, in that order, with the same functions the jobs
 * run. Nothing is queued and nothing is locked here: the cores already take two runs at once (MDL-D19).
 */
export const run = defineCommand({
  name: "reconcile-now",
  usage: "reconcile-now [--client <uuid>] [--day YYYY-MM-DD]",
  options: { client: { type: "string" }, day: { type: "string" } },
  prepare({ client, day }) {
    if (client !== undefined && !isUuid(client)) throw new InvalidInputError({ client: "invalid" });
    // Ids are stored in lower case.
    return { client: client?.toLowerCase(), days: daysToReconcile(day) };
  },
  async execute({ client, days }) {
    const steps = [
      ["openrouter", () => openRouter(client, days)],
      ["railway", railway],
      ["ecb", ecb],
    ] as const;
    let ok = true;
    for (const [step, runStep] of steps) {
      try {
        ok = (await runStep()) && ok;
      } catch (error) {
        console.error(`${step}: failed code=${safeErrorCode(error)}`);
        ok = false;
      }
    }
    return ok;
  },
});
