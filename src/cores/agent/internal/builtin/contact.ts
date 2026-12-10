import { z } from "zod";

import { captureLead, type FieldType, type FormField } from "@/cores/leads";
import { countToolCalls } from "@/cores/conversations";
import { isLocale, type Locale } from "@/platform/i18n";
import { record } from "@/platform/events";

import type { AgentTool } from "../tools";
import type { NoticeGate } from "./notice";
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

const PHONE_HINT = "Phone numbers need the international prefix (+ or 00), for example +34 600 111 222. ";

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
 * What the model reads when a capture is over a limit. It repeats it to the visitor: a turn's limit must
 * not sound like the conversation's, nor say that nothing is saved when an earlier call of the turn saved.
 */
function limitInstruction(spent: boolean, kept: boolean): string {
  const savedAlready = "Details were saved earlier in this message: tell the visitor that those are saved and that only this last attempt is not.";
  if (spent) {
    const outcome = kept ? savedAlready : "Tell the visitor that their details could not be saved here.";
    return `Too many attempts to save in this conversation. Do not call save_contact again. ${outcome}`;
  }
  const outcome = kept
    ? `${savedAlready} If something still has to be changed or added,`
    : "The form is not blocked: tell the visitor that their details are not saved yet, ask for whatever is still missing or for them to try again, and";
  return `No more attempts to save can be made in this message, so do not call save_contact again now. ${outcome} call save_contact when they reply in their next message.`;
}

/**
 * The contact tools of a turn: `begin_contact` and `save_contact`, closed over the session and the turn's notice
 * `gate` (shared with the other tools that need the notice). A lead is saved only if the notice was marked as shown
 * by an EARLIER turn (`shownBefore`, which the caller read once with `contactNoticeShown`): the visitor must have
 * seen it before the data is kept (LED-D4). The tools never mark it: a notice is shown once it is in the stored
 * answer, and `agent` marks it then (AGT-D13), so a call that is cut, a turn that aborts or an answer that is not
 * stored leaves it unmarked and it is shown again. When it was shown before, `begin_contact` is not offered (it would only repeat
 * itself every turn) and `save_contact` carries the phone hint `begin_contact` would have given. Built per turn;
 * its state is the turn's.
 */
export function contactTools(
  turn: BuiltinTurn,
  form: readonly FormField[],
  gate: NoticeGate,
): AgentTool[] {
  const { shownBefore } = gate;
  const { conversationId, clientId, botId, appearanceId, language } = turn;
  const locale: Locale = isLocale(language) ? language : "en";
  const claimNotice = () => gate.claim();

  let earlier: Promise<number> | undefined;
  let reached = 0;
  // Of this turn's captures: those still running, and those that ended without saving (they take nothing from the conversation's limit).
  let running = 0;
  let failed = 0;
  // Whether each capture of this turn saved; the calls of one step run at once, so one may still be running.
  const captures: Promise<boolean>[] = [];

  const hasPhone = form.some((field) => field.type === "phone");
  const saveInput = contactSchema(form, locale);
  const begin: AgentTool<typeof noInput> = {
    name: "begin_contact",
    description:
      "Call this before asking the visitor for any contact detail. It shows the visitor the privacy notice (once per conversation; the tool does it, so do not repeat it) and returns the fields to ask for, with their label, type and whether each is required. When the visitor has answered, call save_contact.",
    inputSchema: noInput,
    async run() {
      const { appendText } = await claimNotice();
      const fields = form.map((field) => ({ key: field.key, label: field.labels[locale], required: field.required, type: field.type }));
      const data = { fields, noticeShown: true, hint: `${hasPhone ? PHONE_HINT : ""}Ask only for these fields.` };
      return appendText === undefined ? { data } : { data, appendText };
    },
    recordInput: () => null,
  };
  const save: AgentTool<typeof saveInput> = {
    name: "save_contact",
    description:
      "Save the contact details the visitor has written in this conversation. " +
      (shownBefore
        ? `The visitor has already seen the privacy notice, so ask only for the fields of this tool. ${hasPhone ? PHONE_HINT : ""}`
        : "Call begin_contact first: nothing is saved until the visitor has seen the privacy notice in an earlier message, and then you will be told to ask the visitor to confirm the details and to call save_contact again after they reply. ") +
      "Pass only values the visitor wrote; never invent or guess one. Returns saved true, or saved false with the code (required, invalid, too_long) of each field that failed, or with _form: limit (too many attempts: follow its instruction) or _form: disabled (the form is off).",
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
      const spent = spentNow();
      if (spent || reached >= MAX_CAPTURES_PER_TURN) {
        const kept = (await Promise.all(captures)).includes(true);
        return { data: { saved: false, errors: { _form: "limit" }, instruction: limitInstruction(spent, kept) } };
      }
      reached += 1;
      running += 1;
      const capture = captureLead({ botId, conversationId, appearanceId, language, fields });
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
      // Only a save counts towards the conversation's limit: a refused one is already bounded by the turn's.
      return { data: result, resultCount: result.saved ? 1 : 0 };
    },
    // Only which fields were given: their values are the visitor's personal data and the client reads this log.
    recordInput: ({ fields }) => ({ fields: Object.keys(fields) }),
  };
  return shownBefore ? [save] : [begin, save];
}
