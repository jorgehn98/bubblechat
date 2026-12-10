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
      const { conversations, leads } = error.counts;
      console.error(`purge-now failed: ${error.code} step=${error.step} deleted conversations=${conversations} leads=${leads}`);
      return false;
    }
    const { conversations, leads, complete } = result;
    if (dryRun) print(`purge-now (dry run, nothing deleted): conversations=${conversations} leads=${leads}`);
    else print(`purge-now: deleted conversations=${conversations} leads=${leads} complete=${complete}`);
    if (!complete) print("purge-now: time ran out with rows left; run it again");
    return true;
  },
});
