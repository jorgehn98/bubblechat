import { analyticsSettings, conversationAnalyses, type Analysis, type Resolution } from "@/cores/analytics";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";
import type { TranscriptAnalysisProps, TranscriptAnalysisView } from "@/ui/templates/transcript/AnalysisCard";

import { withoutInvisible } from "./_view";

type Words = Messages["conversations"]["analysis"];

/** The words of a resolution's pill, for the list and the transcript's header. */
export function resolutionTexts({ resolutions }: Words) {
  return { status: { resolved: resolutions.resolved, unresolved: resolutions.unresolved }, unclear: resolutions.unclear };
}

/**
 * The analyses of a page of conversations (100 at most) by conversation id, in one read. Null when it failed: the
 * page goes without them. Only the error's code is logged, never a text of a conversation.
 */
export async function readAnalyses(scope: Scope, ids: readonly string[]): Promise<Map<string, Analysis> | null> {
  if (ids.length === 0) return new Map();
  try {
    return new Map((await conversationAnalyses(scope, ids)).map((analysis) => [analysis.conversationId, analysis]));
  } catch (error) {
    console.error(`Reading conversation analyses failed: ${safeErrorCode(error)}`);
    return null;
  }
}

/**
 * The model's text, which a visitor can induce: it is only ever painted as plain text, without the control and
 * format characters (bidi overrides...) that would reorder what is read.
 */
const plain = (text: string): string => withoutInvisible(text, true).trim();
// Without repeats: the card keys each phrase by its text.
const phrases = (items: string[]): string[] => [...new Set(items.map(plain).filter(Boolean))];

function doneView(analysis: Analysis, locale: Locale, words: Words): TranscriptAnalysisView {
  return {
    state: "done",
    summary: plain(locale === "es" ? analysis.summaryEs : analysis.summaryEn),
    intent: words.intents[analysis.intent],
    topics: phrases(analysis.topics),
    sentiment: words.sentiments[analysis.sentiment],
    resolution: words.resolutions[analysis.resolution],
    unanswered: phrases(analysis.unanswered),
    ...(analysis.flag !== null && { flag: words.flags[analysis.flag] }),
    // Same style as the transcript's messages.
    analyzedAt: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(analysis.analyzedAt),
  };
}

/** What the card says of a conversation without an analysis; undefined when the settings could not be read. */
async function waiting(scope: Scope, locale: Locale, words: Words): Promise<TranscriptAnalysisProps | undefined> {
  if (scope.kind !== "admin") {
    // TODO(T57-phase2): read `analytics.analyticsStatus(scope)` ({ enabled, idleMinutes }) for any scope, so a client
    // user gets "off" and the minutes like the admin; then drop `conversations.analysis.pendingNoMinutes`.
    return { view: { state: "pending", minutes: "" }, texts: { ...words.card, pending: words.pendingNoMinutes } };
  }
  try {
    const { model, idleMinutes } = await analyticsSettings(scope);
    return model === null
      ? { view: { state: "off" }, settingsHref: "/settings/analytics", texts: words.card }
      : { view: { state: "pending", minutes: new Intl.NumberFormat(locale).format(idleMinutes) }, texts: words.card };
  } catch (error) {
    console.error(`Reading the analytics settings failed: ${safeErrorCode(error)}`);
    return undefined;
  }
}

/** The transcript's analysis block and the resolution of its header; neither when a read failed. */
export async function transcriptAnalysis(
  scope: Scope,
  conversationId: string,
  locale: Locale,
  words: Words,
): Promise<{ resolution?: Resolution; block?: TranscriptAnalysisProps }> {
  const analyses = await readAnalyses(scope, [conversationId]);
  if (analyses === null) return {};
  const found = analyses.get(conversationId);
  if (found === undefined) return { block: await waiting(scope, locale, words) };
  return { resolution: found.resolution, block: { view: doneView(found, locale, words), texts: words.card } };
}
