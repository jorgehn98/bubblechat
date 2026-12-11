import { eq } from "drizzle-orm";

import type { ProviderChoice } from "@/cores/models";
import { getDb, type Executor } from "@/platform/db";

import { knoSettings } from "../schema";
import { EMBEDDING_MODEL } from "./limits";

// A leaf of the core's reads, so the ingest, the search and the settings commands share it without importing each other.

/** What the search of a bot runs with (KNO-D6, KNO-D14); a bot with no row has the defaults. */
export interface SearchSettings {
  agentEnabled: boolean;
  embedding: { model: string; provider?: ProviderChoice };
  /** Null while the reranker is off. */
  rerank: { model: string; provider?: ProviderChoice } | null;
}

export const settingsColumns = {
  agentEnabled: knoSettings.agentEnabled,
  embeddingModel: knoSettings.embeddingModel,
  embeddingProvider: knoSettings.embeddingProvider,
  embeddingProviderOnly: knoSettings.embeddingProviderOnly,
  rerankEnabled: knoSettings.rerankEnabled,
  rerankModel: knoSettings.rerankModel,
  rerankProvider: knoSettings.rerankProvider,
  rerankProviderOnly: knoSettings.rerankProviderOnly,
};

type Row = Pick<typeof knoSettings.$inferSelect, keyof typeof settingsColumns>;

export const choice = (slug: string | null, only: boolean): ProviderChoice | undefined => (slug === null ? undefined : { slug, only });

/** The settings of a bot's search, read in one query. */
export async function searchSettings(botId: string, db: Executor = getDb()): Promise<SearchSettings> {
  const [row] = await db.select(settingsColumns).from(knoSettings).where(eq(knoSettings.botId, botId));
  return toSettings(row);
}

function toSettings(row: Row | undefined): SearchSettings {
  const embeddingProvider = choice(row?.embeddingProvider ?? null, row?.embeddingProviderOnly ?? false);
  const rerankProvider = choice(row?.rerankProvider ?? null, row?.rerankProviderOnly ?? false);
  return {
    agentEnabled: row?.agentEnabled ?? true,
    embedding: { model: row?.embeddingModel ?? EMBEDDING_MODEL, ...(embeddingProvider ? { provider: embeddingProvider } : {}) },
    rerank: row?.rerankEnabled && row.rerankModel ? { model: row.rerankModel, ...(rerankProvider ? { provider: rerankProvider } : {}) } : null,
  };
}

