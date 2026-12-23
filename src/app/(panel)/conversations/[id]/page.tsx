import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { getLocale } from "@/app/_chrome/chrome";
import { getAppearance } from "@/cores/appearances";
import { toInstanceCurrency } from "@/cores/billing";
import { getBot } from "@/cores/bots";
import { ConversationsStoreError, transcript, type ConversationTranscript } from "@/cores/conversations";
import { callsOfConversation, usageByConversation } from "@/cores/models";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import { dictionary, isLocale, plural } from "@/platform/i18n";
import type { TranscriptItem } from "@/ui/templates/transcript/TranscriptTemplate";
import { TranscriptTemplate } from "@/ui/templates/transcript/TranscriptTemplate";
import { fill } from "@/ui/templates/fill";

import { requireScope } from "../../_auth/access";
import { PanelShell } from "../../_shell/PanelShell";
import { resolutionTexts, transcriptAnalysis } from "../_analysis";
import { callRows, languageName, mergeByTime, noticesOf, toolItem, usageCost, type Converted } from "../_view";
import { deleteConversationAction } from "./actions";

type Timed = { at: Date; item: TranscriptItem };
/** Names only decorate the transcript: a failed lookup reads as unknown, it does not fail the page. */
async function named<T>(lookup: Promise<T | null>): Promise<T | null> {
  try {
    return await lookup;
  } catch (error) {
    console.error(`Reading a bot or appearance name failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/**
 * The conversation with its messages, read once per request: the title and the page need the same one. The same null
 * for a malformed id, an unknown one, another client's and an empty conversation.
 */
const readTranscript = cache(async (scope: Scope, id: string): Promise<ConversationTranscript | null> => {
  try {
    return await transcript(scope, id);
  } catch (error) {
    if (!(error instanceof ConversationsStoreError)) throw error;
    console.error(`Reading a conversation failed: ${safeErrorCode(error)}`);
    // The store error only carries a code; the error boundary shows its generic screen.
    throw new Error("The conversation could not be loaded", { cause: error });
  }
});

// The h1 is usually the visitor's own question: their words stay out of the title, which the browser keeps in its history.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ scope }, { id }] = await Promise.all([requireScope(), params]);
  // A page that answers 404 must say so here too: a missing title in the streamed metadata empties the 404's own.
  if ((await readTranscript(scope, id)) === null) notFound();
  const m = dictionary(await getLocale());
  return { title: m.conversations.detail.texts.thread.title };
}

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const signed = await requireScope();
  const { id } = await params;
  const { scope } = signed;
  const found = await readTranscript(scope, id);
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
  const analysis = await transcriptAnalysis(
    scope,
    {
      id: conversation.id,
      lastMessageAt: conversation.lastMessageAt,
      answered: messages.some((message) => message.role === "user") && messages.some((message) => message.role === "assistant"),
      test: conversation.test,
    },
    locale,
    c.analysis,
  );

  // The cost is the admin's alone: a client user's page never reads it.
  let usage;
  let converted: Converted | undefined;
  let modelCalls: Awaited<ReturnType<typeof callsOfConversation>> | undefined;
  if (scope.kind === "admin") {
    try {
      [usage, modelCalls] = await Promise.all([
        usageByConversation(scope, [conversation.id]).then((all) => all.get(conversation.id)),
        callsOfConversation(scope, conversation.id),
      ]);
    } catch (error) {
      console.error(`Reading conversation usage failed: ${safeErrorCode(error)}`);
    }
    if (usage?.costUsd != null) {
      try {
        // With the rate of the day the conversation started.
        converted = await toInstanceCurrency(scope, { amountUsd: usage.costUsd, day: conversation.startedAt.toISOString().slice(0, 10) });
      } catch (error) {
        console.error(`Converting a conversation's cost failed: ${safeErrorCode(error)}`);
      }
    }
  }

  // Same style as the list: a short numeric date reads as another day in the other language (12/8/26).
  const at = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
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
      ...(message.role === "assistant" && message.feedback !== null ? { feedback: message.feedback } : {}),
    },
  }));
  // Everyone sees each call as a translated summary; the internal name and the JSON details (the input
  // as the agent redacted it, in a <pre> as plain text) are built for the admin only, so a client
  // user's page carries neither in its HTML nor in its RSC payload.
  const called: Timed[] = toolCalls.map((call) => ({
    at: call.at,
    item: toolItem(call, { admin: scope.kind === "admin", locale, texts: c.detail.tools }),
  }));
  const items = mergeByTime(spoken, called).map((entry) => entry.item);
  const count = plural(locale, c.messages, conversation.messageCount);
  const started = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(conversation.startedAt);
  const texts = c.detail.texts;
  // Read inside the messages, which carry the conversation's language: their words go in it too, when the panel has it.
  const spokenLanguage = conversation.language.split("-")[0]!.toLowerCase();
  const { markdown } = dictionary(isLocale(spokenLanguage) ? spokenLanguage : locale).conversations.detail.texts;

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
        lang={conversation.language}
        titleLang={conversation.question ? conversation.language : undefined}
        language={languageName(locale, conversation.language)}
        started={fill(c.detail.started, { date: started })}
        bot={bot?.name ?? c.unknownBot}
        items={items}
        counts={{ messages: number.format(conversation.messageCount), toolCalls: number.format(toolCallCount) }}
        // The admin's switch. Without usage rows the template still hides the model, tokens and cost rows.
        showCost={scope.kind === "admin"}
        usage={
          usage && {
            model: usage.models.join(", "),
            tokens: `${number.format(usage.inputTokens)} / ${number.format(usage.outputTokens)}`,
            ...usageCost(locale, usage, converted, c),
          }
        }
        calls={
          modelCalls && {
            rows: callRows(locale, modelCalls.calls, { ...c.detail.calls, atLeast: c.atLeast, below: c.below }),
            truncated: modelCalls.truncated,
            texts: { ...c.detail.calls, truncated: fill(c.detail.calls.truncated, { count: number.format(modelCalls.calls.length) }) },
          }
        }
        status={analysis.resolution}
        test={conversation.test ? c.test : undefined}
        analysis={analysis.block}
        backHref="/conversations"
        deleteAction={deleteConversationAction.bind(null, conversation.id)}
        texts={{
          ...texts,
          markdown,
          ...resolutionTexts(c.analysis),
          thread: { ...texts.thread, meta: truncated ? `${count} · ${c.detail.truncated}` : count },
        }}
      />
    </PanelShell>
  );
}
