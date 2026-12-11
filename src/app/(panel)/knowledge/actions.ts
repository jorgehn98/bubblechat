"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { addText, AddDocumentError, deleteDocument, retryDocument, setAgentEnabled, setEmbeddingSettings, setRerankSettings } from "@/cores/knowledge";
import { ConflictError, InvalidInputError, isUuid, NotFoundError, type Scope } from "@/platform/domain";
import { dictionary, plural } from "@/platform/i18n";
import { readProviderFields } from "@/ui/templates/ProviderFields";
import type { AddDocumentError as AddFailure } from "@/ui/templates/knowledge/AddDocumentDialog";
import type { EmbeddingSettingsProps, RerankSettingsProps } from "@/ui/templates/knowledge/SearchModelsCards";

import { requireAdmin, requireScope } from "../_auth/access";
import { describePathErrors, errorText } from "../_errors";
import { readDocuments } from "./_documents";
import { documentsHref, estimateText } from "./_view";

export type AddTextState = {
  /** After a failed add: what to show, what was typed (React resets the form) and a new key that reopens the dialog. */
  error?: AddFailure;
  values?: { name: string; text: string };
  openKey?: number;
};

export type AgentState = { notice?: { tone: "success" | "danger"; text: string } };

export type EmbeddingState = Partial<Pick<EmbeddingSettingsProps, "notice" | "values" | "errors" | "confirm">>;
export type RerankState = Partial<Pick<RerankSettingsProps, "notice" | "values" | "errors">>;

/**
 * Adds pasted text to the bot the page bound. The id comes from the page but is still a
 * request value: the core checks it against the scope, and anything it cannot see is a
 * NotFoundError. A refusal comes back as state so the dialog reopens with its fields filled. The core
 * checks only the name as a field (`name`: required, too_long); a bad text is an AddDocumentError.
 */
export async function addTextAction(botId: unknown, previous: AddTextState, formData: FormData): Promise<AddTextState> {
  const { scope } = await requireScope();
  const refused = await addPastedText(scope, botId, previous, formData);
  if (refused !== null) return refused;
  refresh();
  return {};
}

/**
 * The add that started from an unanswered question, which the page binds with the bot. Unlike a plain add, it refuses
 * a text with no answer under the question and a name already taken, which would replace that document.
 *
 * Saved, it leaves that question's URL: the dialog would open by itself again as soon as the list re-mounts it.
 * `replace`, so going back returns to the questions. It only redirects: a `refresh()` before the redirect sometimes
 * left the page and its list as they were.
 */
export async function addAnswerAction(botId: unknown, question: unknown, previous: AddTextState, formData: FormData): Promise<AddTextState> {
  const { scope } = await requireScope();
  const refused =
    (await refusedAnswer(scope, botId, String(question), previous, formData)) ?? (await addPastedText(scope, botId, previous, formData));
  if (refused !== null) return refused;
  redirect(documentsHref(String(botId)), "replace");
}

const typed = (formData: FormData) => ({ name: String(formData.get("name") ?? ""), text: String(formData.get("text") ?? "") });

const refusal = (previous: AddTextState, formData: FormData, error: AddFailure): AddTextState => ({
  error,
  values: typed(formData),
  openKey: (previous.openKey ?? 0) + 1,
});

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** How the core compares two names of a bot: without control or invisible characters, NFC, trimmed, any case. */
const nameKey = (name: string): string =>
  name
    .replace(/[\p{Cc}؜​‎‏‪-‮⁠-⁤⁦-⁩﻿]/gu, "")
    .normalize("NFC")
    .trim()
    .toLowerCase();

/** What only an answer is refused for; null when the plain add can take it. */
async function refusedAnswer(scope: Scope, botId: unknown, question: string, previous: AddTextState, formData: FormData): Promise<AddTextState | null> {
  const id = String(botId);
  if (!isUuid(id)) notFound();
  const { name, text } = typed(formData);
  const written = oneLine(text);
  // An empty box keeps the plain add's "fill in this field".
  const unanswered = written !== "" && (written === oneLine(name) || written === oneLine(question));
  const key = nameKey(name);
  const taken = key !== "" && (await readDocuments(scope, id)).some((document) => nameKey(document.name) === key);
  if (!unanswered && !taken) return null;
  const words = dictionary(await getLocale()).knowledge.answer;
  return refusal(previous, formData, {
    mode: "text",
    fields: { ...(taken && { name: words.nameTaken }), ...(unanswered && { text: words.missing }) },
  });
}

/** The add itself: null once saved, or the state that reopens the dialog with what was typed. */
async function addPastedText(scope: Scope, botId: unknown, previous: AddTextState, formData: FormData): Promise<AddTextState | null> {
  const id = String(botId);
  if (!isUuid(id)) notFound();
  const values = typed(formData);
  const refused = (error: AddFailure) => refusal(previous, formData, error);

  try {
    await addText(scope, { botId: id, ...values });
  } catch (error) {
    if (error instanceof AddDocumentError) {
      // An empty box is not a scanned document: it gets the field's own "fill in this field".
      if (error.code === "no_text" && values.text.trim() === "") {
        return refused({ mode: "text", fields: { text: errorText(dictionary(await getLocale()), "required", "text") } });
      }
      return refused({ mode: "text", code: error.code });
    }
    if (error instanceof NotFoundError) notFound();
    if (error instanceof InvalidInputError) {
      // The wording of a client's name (120 characters) would be wrong for a document's (200).
      const described = describePathErrors(dictionary(await getLocale()), error, (path) =>
        path === "name" ? { key: "name", wording: "documentName" } : undefined,
      );
      return refused({ mode: "text", fields: described?.fields, message: described?.form });
    }
    throw error;
  }
  return null;
}

/** Retries the failed document the row bound. One that is gone, or no longer failed, leaves the list as the page shows it. */
export async function retryDocumentAction(documentId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const id = String(documentId);
  if (!isUuid(id)) notFound();
  try {
    await retryDocument(scope, id);
  } catch (error) {
    if (!(error instanceof NotFoundError || error instanceof ConflictError)) throw error;
  }
  refresh();
}

/** Deletes the document the row bound; one that is already gone is the same result. */
export async function deleteDocumentAction(documentId: unknown, _formData: FormData): Promise<void> {
  const { scope } = await requireScope();
  const id = String(documentId);
  if (!isUuid(id)) notFound();
  try {
    await deleteDocument(scope, id);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }
  refresh();
}

/** The admin's "use in the agent" switch for the bot the page bound. The checkbox posts "on" only while it is on. */
export async function agentAction(botId: unknown, _previous: AgentState, formData: FormData): Promise<AgentState> {
  const { scope } = await requireAdmin();
  const id = String(botId);
  if (!isUuid(id)) notFound();
  try {
    await setAgentEnabled(scope, id, formData.get("agentEnabled") === "on");
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  refresh();
  return { notice: { tone: "success", text: dictionary(await getLocale()).knowledge.agentSaved } };
}

/** Where the core's paths go on the cards of the search models; the model's wording is the embedding one where it differs. */
const modelErrors = (wording: string) => (path: string) => (path === "model" ? { key: "model", wording } : path === "provider" ? { key: "provider" } : undefined);

/**
 * The embedding model of the bot the page bound and its provider (KNO-D6). The core tests them first; a new model with
 * documents comes back as an estimate to confirm (the form posts it back as `confirm`), and once saved the bot's
 * documents are reindexed.
 */
export async function embeddingAction(botId: unknown, _previous: EmbeddingState, formData: FormData): Promise<EmbeddingState> {
  const { scope } = await requireAdmin();
  const id = String(botId);
  if (!isUuid(id)) notFound();
  const locale = await getLocale();
  const m = dictionary(locale);
  const provider = readProviderFields(formData, { slug: "provider", mode: "providerMode" });
  const values = { model: String(formData.get("model") ?? ""), provider: provider.values.slug, providerMode: provider.values.mode };
  const confirm = formData.get("confirm");
  let result: Awaited<ReturnType<typeof setEmbeddingSettings>>;
  try {
    result = await setEmbeddingSettings(scope, {
      botId: id,
      model: values.model,
      provider: provider.provider,
      providerOnly: provider.providerOnly,
      ...(typeof confirm === "string" && confirm !== "" ? { confirm } : {}),
    });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    const described = describePathErrors(m, error, modelErrors("embeddingModel"));
    if (described === null) throw error;
    return { values, errors: described.fields, ...(described.form === undefined ? {} : { notice: { tone: "danger", text: described.form } }) };
  }
  const k = m.knowledge;
  if (result.status === "confirm") return { values, confirm: { model: result.model, text: estimateText(locale, k, result.model, result.estimate) } };
  refresh();
  const reindexed = result.status === "saved" ? (result.reindex?.documents ?? 0) : 0;
  return { notice: { tone: "success", text: reindexed > 0 ? plural(locale, k.models.reindexing, reindexed) : k.models.saved } };
}

/** The optional reranker of the bot the page bound (KNO-D14). The switch posts "on" only while it is on. */
export async function rerankAction(botId: unknown, _previous: RerankState, formData: FormData): Promise<RerankState> {
  const { scope } = await requireAdmin();
  const id = String(botId);
  if (!isUuid(id)) notFound();
  const m = dictionary(await getLocale());
  const provider = readProviderFields(formData, { slug: "provider", mode: "providerMode" });
  const values = { enabled: formData.get("rerankEnabled") === "on", model: String(formData.get("model") ?? ""), provider: provider.values.slug, providerMode: provider.values.mode };
  try {
    await setRerankSettings(scope, { botId: id, enabled: values.enabled, model: values.model, provider: provider.provider, providerOnly: provider.providerOnly });
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    const described = describePathErrors(m, error, modelErrors("model"));
    if (described === null) throw error;
    return { values, errors: described.fields, ...(described.form === undefined ? {} : { notice: { tone: "danger", text: described.form } }) };
  }
  refresh();
  return { notice: { tone: "success", text: m.knowledge.models.rerankSaved } };
}
