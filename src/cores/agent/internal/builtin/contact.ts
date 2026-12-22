import { z } from "zod";

import { captureLead, type FieldType, type FormField } from "@/cores/leads";
import { countToolCalls } from "@/cores/conversations";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import type { NoticeGate } from "./notice";
import { quoted } from "./quote";
import type { BuiltinTurn } from "./types";

/** Contacts a conversation may save (LED-D16, anti-spam); over it, the visitor's data is not saved. A turn has no limit of its own. */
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

const PHONE_HINT = "Phone numbers need the international prefix (+ or 00), for example +34 600 111 222. ";

/**
 * The label of a field in the turn's language. `leads.formFields` gives one for every language the bot offers, and
 * the turn's language is one of them (`appearances.brandFor`); English, which every field has, is only a safeguard.
 */
const labelOf = (field: FormField, language: string): string => field.labels[language as keyof FormField["labels"]] ?? field.labels.en;

/**
 * The input of `save_contact`, built from the form: every field is optional here so that a missing required
 * one comes back from `captureLead` as a code for that field instead of as a rejected call, and a key the
 * form does not have is rejected. Each key says, in English, what it is and what the visitor must give.
 */
export function contactSchema(fields: readonly FormField[], language: string) {
  const shape: Record<string, z.ZodOptional<z.ZodString>> = {};
  for (const field of fields) {
    const max = field.type === "textarea" ? MAX_TEXTAREA_CHARS : MAX_VALUE_CHARS;
    shape[field.key] = z
      .string()
      .max(max)
      .optional()
      .describe(`The visitor's ${quoted(labelOf(field, language))}. ${TYPE_HINT[field.type]} ${field.required ? "Required." : "Optional."}`);
  }
  return z.strictObject({ fields: z.strictObject(shape) });
}

const noInput = z.strictObject({});

/**
 * What the model reads when the conversation's limit is reached. It repeats it to the visitor, so it must not
 * say that nothing is saved when an earlier call of the turn saved.
 */
function limitInstruction(kept: boolean): string {
  const outcome = kept
    ? "Details were saved earlier in this message: tell the visitor that those are saved and that only this last attempt is not."
    : "Tell the visitor that their details could not be saved here.";
  return `The limit of contacts that can be saved in this conversation has been reached. Do not call save_contact again. ${outcome}`;
}

/**
 * The contact tools of a turn: `begin_contact` and `save_contact`, closed over the session and the turn's notice
 * `gate` (shared with the other tools that need the notice). A lead is saved only if the notice was marked as shown
 * by an EARLIER turn (`shownBefore`, which the caller read once with `contactNoticeShown`): the visitor must have
 * seen it before the data is kept (LED-D4). The tools never mark it: a notice is shown once it is in the stored
 * answer, and `agent` marks it then (AGT-D13), so a call that is cut, a turn that aborts or an answer that is not
 * stored leaves it unmarked and it is shown again. Both tools are offered in every turn, with the same descriptions: the
 * tools are part of the prompt prefix the provider caches (MDL-D26), so the notice changing state must not change them.
 * `begin_contact` after the notice only returns the fields. Built per turn; its state is the turn's.
 * `created()` says whether a capture of this turn created the conversation's lead (not an update), for the
 * widget's epilogue (AGT-D20); the model is never told.
 */
export function contactTools(
  turn: BuiltinTurn,
  form: readonly FormField[],
  gate: NoticeGate,
): { tools: AgentTool[]; created: () => boolean } {
  const { conversationId, clientId, botId, appearanceId, language } = turn;
  const claimNotice = () => gate.claim();

  let earlier: Promise<number> | undefined;
  let reached = 0;
  // Of this turn's captures: those still running, and those that ended without saving (they take nothing from the conversation's limit).
  let running = 0;
  let failed = 0;
  // Whether each capture of this turn saved; the calls of one step run at once, so one may still be running.
  const captures: Promise<boolean>[] = [];
  let created = false;

  const hasPhone = form.some((field) => field.type === "phone");
  const saveInput = contactSchema(form, language);
  const begin: AgentTool<typeof noInput> = {
    name: "begin_contact",
    description:
      "Call this before asking the visitor for any contact detail. It shows the visitor the privacy notice (once per conversation; the tool does it, so do not repeat it) and returns the fields to ask for, with their label, type and whether each is required. When the visitor has answered, call save_contact.",
    inputSchema: noInput,
    async run() {
      const { appendText } = await claimNotice();
      const fields = form.map((field) => ({ key: field.key, label: labelOf(field, language), required: field.required, type: field.type }));
      const data = { fields, noticeShown: true, hint: `${hasPhone ? PHONE_HINT : ""}Ask only for these fields.` };
      return appendText === undefined ? { data } : { data, appendText };
    },
    recordInput: () => null,
  };
  const save: AgentTool<typeof saveInput> = {
    name: "save_contact",
    description:
      "Save the contact details the visitor has written in this conversation. " +
      `Call begin_contact first, unless the privacy notice already appears in an earlier message: nothing is saved until the visitor has seen it in an earlier message, and if this tool says that it has just been shown, ask the visitor to confirm the details and call save_contact again after they reply. ${hasPhone ? PHONE_HINT : ""}` +
      "Pass only values the visitor wrote; never invent or guess one. To correct or add details after a save, pass only those fields: one left out keeps its saved value, and an empty string removes an optional one, so pass it only when the visitor asks to remove that detail. Returns saved true, or saved false with the code (required, invalid, too_long) of each field that failed, or with _form: limit (too many attempts: follow its instruction) or _form: disabled (the form is off).",
    inputSchema: saveInput,
    // Counted with the other calls that may have effects (conversations.admitToolCall). Its own capture limits
    // (AGT-D14) stay; the personal-data window is for external tools that send the visitor's data on.
    limited: { personalData: false },
    async run({ fields }) {
      const { before, appendText } = await claimNotice();
      if (!before) {
        // The notice is not from an earlier turn: it goes out now (if no call of this turn added it yet) and the details wait for the visitor's reply.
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

      // Saves of earlier turns, counted once; this turn's own are counted as they start.
      earlier ??= countToolCalls({ conversationId, name: "save_contact", status: "ok", withResults: true });
      const saved = await earlier;
      // A capture still running may yet save, so it counts; but the conversation's limit is only reached once the ones before it are settled.
      const spentNow = () => saved + reached - failed >= MAX_CAPTURES_PER_CONVERSATION;
      const stillRunning = () => running > 0;
      while (spentNow() && stillRunning()) await Promise.all(captures);
      if (spentNow()) {
        const kept = (await Promise.all(captures)).includes(true);
        return { data: { saved: false, errors: { _form: "limit" }, instruction: limitInstruction(kept) } };
      }
      reached += 1;
      running += 1;
      const capture = captureLead({ botId, conversationId, appearanceId, language, fields, ...(turn.test === true && { test: true }) });
      captures.push(
        capture
          .then((outcome) => outcome.saved, () => false)
          .then((didSave) => {
            running -= 1;
            if (!didSave) failed += 1;
            return didSave;
          }),
      );
      const result = await capture;
      if (result.saved && result.created) created = true;
      // Only a save counts towards the conversation's limit: a refused one is not a contact. The model reads
      // what it always did: whether the lead was created is not its business, and a new key would change its answers.
      return { data: result.saved ? { saved: true } : result, resultCount: result.saved ? 1 : 0 };
    },
    // Only which fields were given: their values are the visitor's personal data and the client reads this log.
    recordInput: ({ fields }) => ({ fields: Object.keys(fields) }),
  };
  return { tools: [begin, save], created: () => created };
}
