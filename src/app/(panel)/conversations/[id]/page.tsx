import { notFound } from "next/navigation";

import { getLocale } from "@/app/_chrome/chrome";
import { getAppearance } from "@/cores/appearances";
import { getBot } from "@/cores/bots";
import { ConversationsStoreError, transcript, type ConversationTranscript } from "@/cores/conversations";
import { usageByConversation } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import { dictionary, plural, type Locale } from "@/platform/i18n";
import type { TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";
import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { costText, durationText, mergeByTime, noticesOf, toolDetails } from "../_view";
import { deleteConversationAction } from "./actions";

type Timed = { at: Date; item: TranscriptItem };

/** The language's name in the panel's language; the code itself when it is not one Intl knows. */
function languageName(locale: Locale, code: string): string {
  try {
    const name = new Intl.DisplayNames(locale, { type: "language" }).of(code) ?? code;
    // Spanish names come lowercase ("español"); the value stands alone in the header.
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    return code;
  }
}

/** Names only decorate the transcript: a failed lookup reads as unknown, it does not fail the page. */
async function named<T>(lookup: Promise<T | null>): Promise<T | null> {
  try {
    return await lookup;
  } catch (error) {
    console.error(`Reading a bot or appearance name failed: ${safeErrorCode(error)}`);
    return null;
  }
}

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireScope();
  const { id } = await params;
  const { scope } = signed;
  // The same null for a malformed id, an unknown one, another client's and an empty conversation.
  let found: ConversationTranscript | null;
  try {
    found = await transcript(scope, id);
  } catch (error) {
    if (!(error instanceof ConversationsStoreError)) throw error;
    console.error(`Reading a conversation failed: ${safeErrorCode(error)}`);
    // The store error only carries a code; the error boundary shows its generic screen.
    throw new Error("The conversation could not be loaded", { cause: error });
  }
  if (found === null) notFound();
  const { conversation, messages, truncated, toolCalls, toolCallCount } = found;
  const [bot, appearance, locale] = await Promise.all([
    named(getBot(scope, conversation.botId)),
    named(getAppearance(scope, conversation.appearanceId)),
    getLocale(),
  ]);
  const m = dictionary(locale);
  const c = m.conversations;
  const number = new Intl.NumberFormat(locale);

  // The cost is the admin's alone: a client user's page never reads it.
  let usage;
  if (scope.kind === "admin") {
    try {
      usage = (await usageByConversation(scope, [conversation.id])).get(conversation.id);
    } catch (error) {
      console.error(`Reading conversation usage failed: ${safeErrorCode(error)}`);
    }
  }

  const at = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" });
  // Message text is untrusted: the visitor's is rendered as plain text, the assistant's only
  // through renderMarkdown (in the template), the transcript's single HTML gate.
  const spoken: Timed[] = messages.map((message) => ({
    at: message.at,
    item: {
      kind: "message",
      id: String(message.id),
      from: message.role === "user" ? "visitor" : "assistant",
      text: message.text,
      time: message.complete ? at.format(message.at) : `${at.format(message.at)} · ${c.detail.incomplete}`,
    },
  }));
  // A tool call's input was redacted by the agent when it was recorded, and the details go into a
  // <pre> as plain text; admin and client see the same, since the calls are not a cost.
  const called: Timed[] = toolCalls.map((call) => ({
    at: call.at,
    item: {
      kind: "tool",
      id: call.id,
      name: call.name,
      duration: durationText(locale, call.durationMs),
      ok: call.status === "ok",
      details: toolDetails(call),
    },
  }));
  const items = mergeByTime(spoken, called).map((entry) => entry.item);
  const count = plural(locale, c.messages, conversation.messageCount);
  const started = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(conversation.startedAt);
  const texts = c.detail.texts;

  return (
    <PanelShell signed={signed} section="conversations" path={`/conversations/${conversation.id}`}>
      <TranscriptTemplate
        title={conversation.question ?? fill(c.detail.untitled, { date: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(conversation.startedAt) })}
        appearance={
          appearance
            ? { name: appearance.name, coat: appearance.accent, domain: appearance.domains[0] ?? "" }
            : { name: c.unknownAppearance, coat: "", domain: "" }
        }
        notices={appearance ? noticesOf(appearance, conversation.language) : undefined}
        language={languageName(locale, conversation.language)}
        started={fill(c.detail.started, { date: started })}
        bot={bot?.name ?? c.unknownBot}
        items={items}
        counts={{ messages: number.format(conversation.messageCount), toolCalls: number.format(toolCallCount) }}
        // Without usage rows the template hides the model, tokens and cost rows.
        showCost={usage !== undefined}
        usage={
          usage && {
            model: usage.models.join(", "),
            tokens: `${number.format(usage.inputTokens)} / ${number.format(usage.outputTokens)}`,
            cost: costText(locale, usage, c) ?? "—",
          }
        }
        backHref="/conversations"
        deleteAction={deleteConversationAction.bind(null, conversation.id)}
        texts={{ ...texts, thread: { ...texts.thread, meta: truncated ? `${count} · ${c.detail.truncated}` : count } }}
      />
    </PanelShell>
  );
}
