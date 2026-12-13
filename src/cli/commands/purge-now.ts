import { purgeDue, PurgeFailedError } from "@/crosscut/privacy";

import { defineCommand, print } from "../_command";

/** The daily retention purge now, in this process; with `--dry-run`, only what it would delete. */
export const run = defineCommand({
  name: "purge-now",
  usage: "purge-now [--dry-run]",
  options: { "dry-run": { type: "boolean" } },
  prepare: (values) => ({ dryRun: values["dry-run"] === true }),
  async execute({ dryRun }) {
    let result;
    try {
      result = await purgeDue({ dryRun });
    } catch (error) {
      if (!(error instanceof PurgeFailedError)) throw error;
      const { conversations, leads, alerts } = error.counts;
      console.error(`purge-now failed: ${error.code} step=${error.step} deleted conversations=${conversations} leads=${leads} alerts=${alerts}`);
      return false;
    }
    const { conversations, leads, alerts, complete } = result;
    if (dryRun) print(`purge-now (dry run, nothing deleted): conversations=${conversations} leads=${leads} alerts=${alerts}`);
    else print(`purge-now: deleted conversations=${conversations} leads=${leads} alerts=${alerts} complete=${complete}`);
    if (!complete) print("purge-now: time ran out with rows left; run it again");
    return true;
  },
});
