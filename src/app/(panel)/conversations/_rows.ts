import type { Analysis } from "@/cores/analytics";
import type { ConversationSummary } from "@/cores/conversations";
import { markdownExcerpt } from "@/markdown/text";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import type { ConversationRow } from "@/ui/templates/conversations/ConversationList";

import type { Names } from "./_labels";

/**
 * The list's rows: when, appearance and bot by name, the question and the answer's text. `cost` gives
 * the admin's estimate of a conversation (never for a client user, whose rows carry none). A row with an
 * analysis in `analyses` also says its resolution, its intent and, when flagged, why. A test conversation of the
 * panel's «Probar» view carries the test label.
 */
export function conversationRows(
  items: ConversationSummary[],
  names: Names,
  locale: Locale,
  c: Messages["conversations"],
  cost: (id: string) => string | undefined = () => undefined,
  analyses: ReadonlyMap<string, Analysis> = new Map(),
): ConversationRow[] {
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return items.map((item) => {
    const appearance = names.appearances.get(item.appearanceId);
    const analysis = analyses.get(item.id);
    return {
      id: item.id,
      href: `/conversations/${item.id}`,
      time: when.format(item.lastMessageAt),
      dateTime: item.lastMessageAt.toISOString(),
      appearance: { name: appearance?.name ?? c.unknownAppearance, coat: appearance?.accent ?? "" },
      bot: names.bots.get(item.botId)?.name ?? c.unknownBot,
      question: item.question ?? c.noQuestion,
      // The answer is the assistant's Markdown: the excerpt shows its text without the markers.
      // An answer with nothing to read once rendered (an empty code block) has no excerpt.
      answer: (item.answer === null ? "" : markdownExcerpt(item.answer)) || undefined,
      messages: plural(locale, c.messages, item.messageCount),
      cost: cost(item.id),
      ...(item.test && { test: c.test }),
      ...(analysis && {
        status: analysis.resolution,
        intent: c.analysis.intents[analysis.intent],
        flag: analysis.flag === null ? undefined : c.analysis.flags[analysis.flag],
      }),
    };
  });
}