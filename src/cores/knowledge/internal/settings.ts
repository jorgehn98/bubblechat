import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { agentConfig } from "@/cores/bots";
import { embed, isModelSlug, MissingApiKeyError, ModelCallError, providerSlugField, type ProviderChoice } from "@/cores/models";
import { record as audit } from "@/platform/audit";
import { getDb } from "@/platform/db";
import { actorOf, assertAdmin, InvalidInputError, NotFoundError, parseInput, type AdminScope } from "@/platform/domain";

import { knoSettings } from "../schema";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./limits";
import { countOutdatedEmbeddings, requeueOutdatedEmbeddings } from "./reindex";
import { choice, settingsColumns } from "./search-settings";
import { lockBot, visibleBot } from "./store";

/** The models of a bot's search as the admin's panel shows them. */
export interface SearchModels {
  embeddingModel: string;
  /** The instance's default, which a bot with no setting uses. */
  defaultEmbeddingModel: string;
  /** Every embedding model must give vectors of this size (KNO-D6). */
  dimensions: number;
  embeddingProvider: string | null;
  embeddingProviderOnly: boolean;
  rerankEnabled: boolean;
  /** Kept while the reranker is off, so switching it on again needs no retyping. */
  rerankModel: string | null;
  rerankProvider: string | null;
  rerankProviderOnly: boolean;
}

/** The models a bot's search uses, for the admin (the client never sees the agent's configuration, BOT-D2). */
export async function searchModels(scope: AdminScope, botId: string): Promise<SearchModels> {
  assertAdmin(scope);
  await visibleBot(scope, botId);
  const [row] = await getDb().select(settingsColumns).from(knoSettings).where(eq(knoSettings.botId, botId));
  return {
    embeddingModel: row?.embeddingModel ?? EMBEDDING_MODEL,
    defaultEmbeddingModel: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    embeddingProvider: row?.embeddingProvider ?? null,
    embeddingProviderOnly: row?.embeddingProviderOnly ?? false,
    rerankEnabled: row?.rerankEnabled ?? false,
    rerankModel: row?.rerankModel ?? null,
    rerankProvider: row?.rerankProvider ?? null,
    rerankProviderOnly: row?.rerankProviderOnly ?? false,
  };
}

const modelField = z.string("invalid").trim().min(1, "required").refine(isModelSlug, "invalid");
const providerFields = { provider: providerSlugField.nullable(), providerOnly: z.boolean("invalid") };

const embeddingSchema = z.strictObject({
  botId: z.string().max(128),
  model: modelField,
  ...providerFields,
  /** The `confirm` key of the estimate the admin saw and accepted (`confirmKey`); any other change is tested and estimated first. */
  confirm: z.string().max(400).optional(),
});

/** A short text for the test embedding: no data of anyone, and as cheap as an embedding gets. */
export const PREFLIGHT_TEXT = "BubbleChat embedding check";

/** What a change of the embedding model costs: the documents reindexed and a floor of their tokens, with a price when the test call reported one. */
export interface ReindexEstimate {
  documents: number;
  chunks: number;
  estimatedTokens: number;
  /** USD credits, from the price per token of the test call; null when it reported no cost or no tokens. */
  estimatedUsd: string | null;
}

type Reindex = { documents: number; queued: number };

export type EmbeddingChange =
  /** Nothing to change; `reindex` when documents a previous save left of another model were sent through the ingest again. */
  | { status: "unchanged"; reindex?: Reindex }
  /**
   * The model changes and the bot has documents to embed again: nothing was saved. The admin confirms this estimate by
   * sending `confirm` back with the same settings.
   */
  | { status: "confirm"; model: string; confirm: string; estimate: ReindexEstimate }
  /** Saved; `reindex` when the model changed and documents were sent through the ingest again. */
  | { status: "saved"; reindex?: Reindex };

/**
 * What a confirmation names: the exact model and provider that passed the test call and were estimated. Confirming the
 * same settings saves without a second test; changing the model or the provider after the estimate makes the key
 * differ, so they are tested and estimated again. It is not a secret: only the admin can send it, and a forged one can
 * only skip the test of the admin's own change, whose failure then shows as failed ingests and a keyword-only search.
 */
const confirmKey = (settings: { embeddingModel: string; embeddingProvider: string | null; embeddingProviderOnly: boolean }) =>
  [settings.embeddingModel, settings.embeddingProvider ?? "", settings.embeddingProviderOnly ? "only" : "prefer"].join("|");

/**
 * Sets a bot's embedding model and its provider (KNO-D6). Admin only. Before saving, a test embedding of a short text
 * with the new settings must come back with `EMBEDDING_DIMENSIONS` (1536) numbers (`models.embed`, recorded in mdl_calls like any
 * other): a model or provider that fails, or gives vectors of another size, is refused in the `model` field
 * (`preflight_failed`, `dimensions_mismatch`, `missing_key`) and nothing changes. A new model with documents to
 * embed again answers `confirm` with an estimate; sending its key back saves without testing again (`confirmKey`), and
 * the bot's documents go through the existing reindex (`requeueOutdatedEmbeddings`). A change of provider alone embeds
 * nothing again: the same model gives vectors of the same space. A save that changes nothing still sends through the
 * reindex the documents of another model that a save left behind (its reindex failed after the commit). The default
 * model is stored as no setting (null), so the bot follows the instance's default. Audited with the names of the fields
 * that changed.
 */
export async function setEmbeddingSettings(scope: AdminScope, input: z.input<typeof embeddingSchema>): Promise<EmbeddingChange> {
  assertAdmin(scope);
  const wanted = parseInput(embeddingSchema, input);
  const owner = await visibleBot(scope, wanted.botId);
  const config = await agentConfig(wanted.botId);
  if (!config) throw new NotFoundError();
  const [row] = await getDb().select(settingsColumns).from(knoSettings).where(eq(knoSettings.botId, wanted.botId));
  // As stored: the default model is null, so a bot that has it follows the instance's default if the code changes it.
  // Compared as stored too, so saving the default over a row that names it explicitly clears it.
  const current = {
    embeddingModel: row?.embeddingModel ?? null,
    embeddingProvider: row?.embeddingProvider ?? null,
    embeddingProviderOnly: row?.embeddingProviderOnly ?? false,
  };
  const provider = choice(wanted.provider, wanted.provider !== null && wanted.providerOnly);
  const next = {
    embeddingModel: wanted.model === EMBEDDING_MODEL ? null : wanted.model,
    embeddingProvider: provider?.slug ?? null,
    embeddingProviderOnly: provider?.only ?? false,
  };
  const fields = (Object.keys(next) as (keyof typeof next)[]).filter((field) => next[field] !== current[field]);
  if (fields.length === 0) {
    // Idempotent: what is already processing is not taken again, and a bot with nothing outdated writes nothing.
    const { documents, queued } = await requeueOutdatedEmbeddings({ botId: wanted.botId });
    return documents > 0 ? { status: "unchanged", reindex: { documents, queued } } : { status: "unchanged" };
  }

  // What the vectors are made with: naming the default explicitly, or no longer naming it, changes nothing of that.
  const modelChanges = wanted.model !== (current.embeddingModel ?? EMBEDDING_MODEL);
  const key = confirmKey({ ...next, embeddingModel: wanted.model });
  // Only clearing a default that a row named explicitly calls nothing new: nothing to test.
  const callsChange = modelChanges || fields.some((field) => field !== "embeddingModel");
  // The settings of an estimate the admin accepted have passed the test call already.
  if (callsChange && !(modelChanges && wanted.confirm === key)) {
    const usage = await preflight(config, wanted.botId, wanted.model, provider);
    if (modelChanges) {
      const counted = await countOutdatedEmbeddings({ botId: wanted.botId, model: wanted.model });
      if (counted.documents > 0) {
        return { status: "confirm", model: wanted.model, confirm: key, estimate: { ...counted, estimatedUsd: priced(counted.estimatedTokens, usage) } };
      }
    }
  }

  await getDb().transaction(async (tx) => {
    // Under the bot's lock, as the swap of an ingest (KNO-D5): one that embedded with the old model sees the change
    // and embeds again instead of storing vectors no search reads.
    await lockBot(tx, wanted.botId);
    await tx
      .insert(knoSettings)
      .values({ botId: wanted.botId, ...next })
      .onConflictDoUpdate({ target: knoSettings.botId, set: { ...next, updatedAt: sql`now()` } });
    await audit(actorOf(scope), { type: "bot", id: wanted.botId, clientId: owner.clientId }, { action: "knowledge.set_embedding", fields }, tx);
  });
  if (!modelChanges) return { status: "saved" };
  const { documents, queued } = await requeueOutdatedEmbeddings({ botId: wanted.botId });
  return { status: "saved", reindex: { documents, queued } };
}

/** The test embedding of a change; its failure is the field's error, never the provider's message. */
async function preflight(config: { clientId: string; zdr: boolean }, botId: string, model: string, provider: ProviderChoice | undefined) {
  try {
    const { usage } = await embed({
      clientId: config.clientId,
      botId,
      model,
      dimensions: EMBEDDING_DIMENSIONS,
      values: [PREFLIGHT_TEXT],
      ...(provider ? { provider } : {}),
      privacy: { zdr: config.zdr },
    });
    return usage;
  } catch (error) {
    if (error instanceof MissingApiKeyError) throw new InvalidInputError({ model: "missing_key" });
    if (error instanceof ModelCallError) throw new InvalidInputError({ model: error.code === "dimensions_mismatch" ? "dimensions_mismatch" : "preflight_failed" });
    throw error;
  }
}

/** Tokens at the test call's price per token, in USD credits with 6 significant digits; null without a price. */
function priced(tokens: number, usage: { tokens: number | null; costUsd: string | null }): string | null {
  if (usage.costUsd === null || usage.tokens === null || usage.tokens === 0) return null;
  return String(Number(((tokens * Number(usage.costUsd)) / usage.tokens).toPrecision(6)));
}

const rerankSchema = z
  .strictObject({
    botId: z.string().max(128),
    enabled: z.boolean("invalid"),
    // Optional while the reranker is off: it is kept for when it is switched on again.
    model: z.string("invalid").trim().refine((value) => value === "" || isModelSlug(value), "invalid").nullable(),
    ...providerFields,
  })
  .superRefine(({ enabled, model }, context) => {
    if (enabled && (model === null || model === "")) context.addIssue({ code: "custom", path: ["model"], message: "required" });
  });

/**
 * Switches a bot's reranker on or off and sets its model and provider (KNO-D14). Admin only, off by default. No test
 * call: a reranker that fails falls back to the order of the search, so a wrong id costs a degraded search, which the
 * activity shows. Audited with the names of the fields that changed.
 */
export async function setRerankSettings(scope: AdminScope, input: z.input<typeof rerankSchema>): Promise<void> {
  assertAdmin(scope);
  const wanted = parseInput(rerankSchema, input);
  const owner = await visibleBot(scope, wanted.botId);
  const provider = choice(wanted.provider, wanted.provider !== null && wanted.providerOnly);
  const next = {
    rerankEnabled: wanted.enabled,
    rerankModel: wanted.model === null || wanted.model === "" ? null : wanted.model,
    rerankProvider: provider?.slug ?? null,
    rerankProviderOnly: provider?.only ?? false,
  };
  const current = await searchModels(scope, wanted.botId);
  const fields = (Object.keys(next) as (keyof typeof next)[]).filter((field) => next[field] !== current[field]);
  if (fields.length === 0) return;
  await getDb().transaction(async (tx) => {
    await lockBot(tx, wanted.botId);
    await tx
      .insert(knoSettings)
      .values({ botId: wanted.botId, ...next })
      .onConflictDoUpdate({ target: knoSettings.botId, set: { ...next, updatedAt: sql`now()` } });
    await audit(actorOf(scope), { type: "bot", id: wanted.botId, clientId: owner.clientId }, { action: "knowledge.set_rerank", fields }, tx);
  });
}
