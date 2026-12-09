"use server";

import { refresh } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { addText, AddDocumentError, deleteDocument, retryDocument, setAgentEnabled } from "@/cores/knowledge";
import { ConflictError, InvalidInputError, isUuid, NotFoundError, type Scope } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type { AddDocumentError as AddFailure } from "@/ui/templates/knowledge/AddDocumentDialog";

import { requireAdmin, requireScope } from "../_auth/access";
import { describePathErrors, errorText } from "../_errors";
import { readDocuments } from "./_documents";
import { documentsHref } from "./_view";

export type AddTextState = {
  /** After a failed add: what to show, what was typed (React resets the form) and a new key that reopens the dialog. */
  error?: AddFailure;
  values?: { name: string; text: string };
  openKey?: number;
};

export type AgentState = { notice?: { tone: "success" | "danger"; text: string } };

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
