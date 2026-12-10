import { countOutdatedEmbeddings, ingest, ingestJob, requeueOutdatedEmbeddings } from "@/cores/knowledge";
import { getEnv } from "@/platform/config/env";
import { InvalidInputError, isUuid } from "@/platform/domain";
import { registerJob, startSender } from "@/platform/jobs";

import { defineCommand, print } from "../_command";

/**
 * Embeds again the documents whose vectors are of another embedding model, from their stored text (KNO-D12).
 * Without `--confirm` it only counts them. With it, it queues them and the server's worker does the work.
 */
export const run = defineCommand({
  name: "reindex-knowledge",
  usage: "reindex-knowledge [--bot <uuid>] [--confirm]",
  options: { bot: { type: "string" }, confirm: { type: "boolean" } },
  prepare({ bot, confirm }) {
    if (bot !== undefined && !isUuid(bot)) throw new InvalidInputError({ bot: "invalid" });
    // Ids are stored in lower case.
    return { botId: bot?.toLowerCase(), confirm: confirm === true };
  },
  async start({ confirm }) {
    if (!confirm) return;
    // Send-only: registering the job creates its queue; nothing is worked in this process.
    registerJob(ingestJob.name, (data) => ingest(data), ingestJob.options);
    await startSender({ url: getEnv().DATABASE_URL });
  },
  async execute({ botId, confirm }) {
    if (!confirm) {
      const { documents, chunks, estimatedTokens, skipped } = await countOutdatedEmbeddings({ botId });
      print(`reindex-knowledge: documents=${documents} chunks=${chunks} estimated_tokens=${estimatedTokens} skipped=${skipped}`);
      if (documents === 0) {
        print(`reindex-knowledge: nothing to reindex${skipped > 0 ? "; the skipped ones have a newer version processing or failed" : ""}`);
        return true;
      }
      print("reindex-knowledge: nothing was queued; run it again with --confirm to queue these documents");
      return true;
    }
    const { documents, queued, skipped } = await requeueOutdatedEmbeddings({ botId });
    print(`reindex-knowledge: documents=${documents} queued=${queued} skipped=${skipped}`);
    if (queued === documents) return true;
    console.error(`reindex-knowledge: ${documents - queued} not queued; they stay processing and the server's hourly sweep queues them again`);
    return false;
  },
});
