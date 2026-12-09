"use server";

import { randomUUID } from "node:crypto";

import { getLocale } from "@/app/_chrome/chrome";
import { getBot } from "@/cores/bots";
import { getClient } from "@/cores/clients";
import { ConversationsStoreError } from "@/cores/conversations";
import { LeadsStoreError } from "@/cores/leads";
import { ModelsStoreError } from "@/cores/models";
import { eraseSubject, findSubject, type SubjectQuery } from "@/crosscut/privacy";
import { InvalidInputError } from "@/platform/domain";
import { dictionary } from "@/platform/i18n";
import type { ErasureView, PrivacyKind, PrivacyResults } from "@/ui/templates/privacy/PrivacyTemplate";

import { requireAdmin } from "../_auth/access";
import { errorText } from "../_errors";
import { readSelection } from "./_ids";
import { reportView, resultsView } from "./_view";

export type PrivacyState = {
  /** What the search form shows again: React resets a form once its action ends. */
  values?: { kind: PrivacyKind; value: string };
  errors?: { value?: string };
  formError?: string;
  /** The candidates of the last search, as text: the value searched is not in them. */
  results?: PrivacyResults;
  /**
   * Which search the candidates are of. A refusal keeps it with them, so the screen can tell "the same candidates
   * again" from "new ones" by this and not by the identity of an object, which a round trip to the server never keeps.
   */
  searchId?: string;
  /** After an erasure: what was erased and what stays outside; the candidates are gone. */
  report?: ErasureView;
};

const KINDS = ["email", "phone", "conversationId"] as const satisfies readonly PrivacyKind[];
const WORDING = { email: "subjectEmail", phone: "subjectPhone", conversationId: "subjectConversation" } as const;

/**
 * A store failure is not the admin's to fix: it is logged with its code alone (a search carries an email
 * or a phone, and a store error never does) and the panel's error screen answers. The cause stays the
 * store error, which has a code and no message of its own.
 */
function failed(error: unknown): never {
  if (error instanceof ConversationsStoreError || error instanceof LeadsStoreError || error instanceof ModelsStoreError) {
    console.error(`A privacy request failed: ${error.code}`);
    throw new Error("The privacy request failed", { cause: error });
  }
  throw error;
}

const named = (entries: ReadonlyArray<readonly [string, string | undefined]>) =>
  new Map(entries.flatMap(([id, name]) => (name === undefined ? [] : [[id, name] as const])));

/** The names of the bots and clients of a search, one read each; a bot or client that cannot be read has no name. */
async function namesOf(scope: Parameters<typeof getBot>[0], botIds: Set<string>, clientIds: Set<string>) {
  const [bots, clients] = await Promise.all([
    Promise.all([...botIds].map(async (id) => [id, (await getBot(scope, id))?.name] as const)),
    Promise.all([...clientIds].map(async (id) => [id, (await getClient(scope, id))?.name] as const)),
  ]);
  return { bots: named(bots), clients: named(clients) };
}

/**
 * The privacy screen's one action, told apart by the hidden `intent`:
 * - `search` (kind, value): finds the candidates. The value is a field of this POST: it is in no URL and
 *   in no state of ours (the audit keeps only which kind was searched).
 * - `erase` (leadIds, conversationIds, confirm): erases what the admin ticked, once the typed word is
 *   the one the panel asks for; the report replaces the candidates.
 * - `reset`: back to an empty screen.
 */
export async function privacyAction(previous: PrivacyState, formData: FormData): Promise<PrivacyState> {
  const { scope } = await requireAdmin();
  const locale = await getLocale();
  const m = dictionary(locale);
  const intent = formData.get("intent");

  if (intent === "search") {
    const requested = formData.get("kind");
    const kind = KINDS.find((candidate) => candidate === requested) ?? "email";
    const value = String(formData.get("value") ?? "").trim();
    const values = { kind, value };
    if (value === "") return { values, errors: { value: errorText(m, "required") } };
    let found;
    try {
      found = await findSubject(scope, { [kind]: value } as SubjectQuery);
    } catch (error) {
      if (error instanceof InvalidInputError) {
        // The cores name the key they refused (email, phone, conversationId); anything else is the form's.
        const [path, code] = Object.entries(error.fields)[0] ?? ["input", "invalid"];
        return path === kind ? { values, errors: { value: errorText(m, code, WORDING[kind]) } } : { values, formError: m.privacy.search.formError };
      }
      return failed(error);
    }
    const names = await namesOf(
      scope,
      new Set([...found.leads, ...found.conversations].map((row) => row.botId)),
      new Set([...found.leads, ...found.conversations].map((row) => row.clientId)),
    );
    return { values, searchId: randomUUID(), results: resultsView(found, names, locale, m.privacy.results, m.privacy.unknown) };
  }

  if (intent === "erase") {
    const t = m.privacy.actions.erase;
    // A refusal keeps the candidates on screen, so the admin can fix it and try again.
    const selection = readSelection(formData);
    if (selection === null) return { ...previous, formError: t.none };
    if (String(formData.get("confirm") ?? "").trim() !== t.word) return { ...previous, formError: t.mismatch };
    try {
      // Only the report: what was searched is the erased person's email or phone, and must not stay in the form.
      return { report: reportView(await eraseSubject(scope, selection), locale) };
    } catch (error) {
      if (error instanceof InvalidInputError) return { ...previous, formError: errorText(m, "invalid") };
      return failed(error);
    }
  }

  // reset, or anything a tampered form sends.
  return {};
}
