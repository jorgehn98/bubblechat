import { z } from "zod";

import { captureLead, type FieldType, type FormField } from "@/cores/leads";
import { countToolCalls, markContactNotice } from "@/cores/conversations";
import { isLocale, type Locale } from "@/platform/i18n";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import { noticeFor } from "./notice";
import { quoted } from "./quote";
import type { BuiltinTurn } from "./types";

/** Captures a turn may make, and a conversation (LED-D16); over either, the visitor's data is not saved. */
export const MAX_CAPTURES_PER_TURN = 2;
export const MAX_CAPTURES_PER_CONVERSATION = 10;

/** The same limits the core enforces on a value: 500 characters, 2000 in a textarea. */
const MAX_VALUE_CHARS = 500;
const MAX_TEXTAREA_CHARS = 2000;

const TYPE_HINT: Record<FieldType, string> = {
  text: "Short text.",
  email: "An email address.",
  phone: "A phone number WITH the international prefix: it must start with + or 00 (for example +34 600 111 222). A number without it is refused.",
  textarea: "Free text; it may span several lines.",
};

const PHONE_HINT = "Phone numbers need the international prefix (+ or 00), for example +34 600 111 222.";

/**
 * The input of `save_contact`, built from the form: every field is optional here so that a missing required
 * one comes back from `captureLead` as a code for that field instead of as a rejected call, and a key the
 * form does not have is rejected. Each key says, in English, what it is and what the visitor must give.
 */
export function contactSchema(fields: readonly FormField[], locale: Locale) {
  const shape: Record<string, z.ZodOptional<z.ZodString>> = {};
  for (const field of fields) {
    const max = field.type === "textarea" ? MAX_TEXTAREA_CHARS : MAX_VALUE_CHARS;
    shape[field.key] = z
      .string()
      .max(max)
      .optional()
      .describe(`The visitor's ${quoted(field.labels[locale])}. ${TYPE_HINT[field.type]} ${field.required ? "Required." : "Optional."}`);
  }
  return z.strictObject({ fields: z.strictObject(shape) });
}

const noInput = z.strictObject({});

/**
 * The contact tools of a turn: `begin_contact` and `save_contact`, closed over the session. The notice is shown
 * once per conversation, atomically, and `save_contact` saves nothing in the turn that shows it: the visitor
 * must have seen the notice before the data is kept, so a save needs a notice from an EARLIER turn (LED-D4).
 * Built per turn; its state is the turn's.
 */
export function contactTools(turn: BuiltinTurn, form: readonly FormField[]): AgentTool[] {
  const { conversationId, clientId, botId, appearanceId, language } = turn;
  const locale: Locale = isLocale(language) ? language : "en";

  // One mark per turn decides it all: the text if this turn showed the notice, null if an earlier turn did.
  // The text is read before the mark, so a notice that cannot be read is never marked as shown.
  let marking: Promise<string | null> | undefined;
  let appended = false;
  const noticeOfTurn = async (): Promise<{ shownThisTurn: boolean; appendText?: string }> => {
    marking ??= (async () => {
      const text = await noticeFor(appearanceId, language);
      return (await markContactNotice(conversationId)).firstTime ? text : null;
    })();
    const text = await marking;
    if (text === null) return { shownThisTurn: false };
    // Whoever asks first adds it to the answer; the others of the turn only know it was shown.
    if (appended) return { shownThisTurn: true };
    appended = true;
    return { shownThisTurn: true, appendText: text };
  };

  let before: Promise<number> | undefined;
  let reached = 0;

  const saveInput = contactSchema(form, locale);
  const begin: AgentTool<typeof noInput> = {
    name: "begin_contact",
    description:
      "Call this before asking the visitor for any contact detail. It shows the visitor the privacy notice (once per conversation; the tool does it, so do not repeat it) and returns the fields to ask for, with their label, type and whether each is required. When the visitor has answered, call save_contact.",
    inputSchema: noInput,
    async run() {
      const { appendText } = await noticeOfTurn();
      const fields = form.map((field) => ({ key: field.key, label: field.labels[locale], required: field.required, type: field.type }));
      const data = { fields, noticeShown: true, hint: `${PHONE_HINT} Ask only for these fields.` };
      return appendText === undefined ? { data } : { data, appendText };
    },
    recordInput: () => null,
  };
  const save: AgentTool<typeof saveInput> = {
    name: "save_contact",
    description:
      "Save the contact details the visitor has written in this conversation. Call begin_contact first: nothing is saved until the visitor has seen the privacy notice in an earlier message, and then you will be told to ask the visitor to confirm the details and to call save_contact again after they reply. Pass only values the visitor wrote; never invent or guess one. Returns saved true, or the code (required, invalid, too_long) of each field that failed.",
    inputSchema: saveInput,
    async run({ fields }) {
      const { shownThisTurn, appendText } = await noticeOfTurn();
      if (shownThisTurn) {
        // The model skipped begin_contact: the notice goes out now and the details wait for the visitor's reply.
        if (appendText !== undefined) {
          await record({ level: "info", code: "agent.contact_notice_fallback", clientId, subjectType: "conversation", subjectId: conversationId });
        }
        const data = {
          saved: false,
          noticeShown: true,
          instruction: "The privacy notice has just been shown to the visitor and nothing was saved. Ask the visitor to confirm the details, and call save_contact again after they reply.",
        };
        return appendText === undefined ? { data } : { data, appendText };
      }

      // Calls that did their work in earlier steps and turns, counted once; this turn's own are counted as they start.
      before ??= countToolCalls({ conversationId, name: "save_contact", status: "ok", withResults: true });
      const earlier = await before;
      if (reached >= MAX_CAPTURES_PER_TURN || earlier + reached >= MAX_CAPTURES_PER_CONVERSATION) {
        return { data: { saved: false, errors: { _form: "limit" } } };
      }
      reached += 1;
      const result = await captureLead({ botId, conversationId, appearanceId, language, fields });
      return { data: result, resultCount: 1 };
    },
    // Only which fields were given: their values are the visitor's personal data and the client reads this log.
    recordInput: ({ fields }) => ({ fields: Object.keys(fields) }),
  };
  return [begin, save];
}
