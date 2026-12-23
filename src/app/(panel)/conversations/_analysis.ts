import { ANALYTICS_LIMITS, analyticsStatus, conversationAnalyses, type Analysis, type Resolution } from "@/cores/analytics";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";
import type { Locale, Messages } from "@/platform/i18n";
import type { TranscriptAnalysisProps, TranscriptAnalysisView } from "@/ui/templates/transcript/AnalysisCard";

import { withoutInvisible } from "./_view";

type Words = Messages["conversations"]["analysis"];

export const ANALYTICS_SETTINGS_HREF = "/settings/analytics";

/** Whether the analysis runs and after how long, for any scope; null when it could not be read. */
export async function readStatus(scope: Scope): Promise<{ enabled: boolean; idleMinutes: number } | null> {
  try {
    return await analyticsStatus(scope);
  } catch (error) {
    console.error(`Reading the analytics status failed: ${safeErrorCode(error)}`);
    return null;
  }
}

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

/** What eligibility is decided on, as the transcript read it. */
export type AnalysedSubject = {
  id: string;
  lastMessageAt: Date;
  /** It has a visitor message and an answer. */
  answered: boolean;
  /** Of the panel's «Probar» view: the job never takes it (CNV-D18). */
  test: boolean;
};

/**
 * Whether the analysis job can still take a conversation without an analysis: it only takes answered ones whose
 * last message is within its window. The runs a conversation has already failed are not readable from here, so one
 * that spent its three still reads as pending until it leaves the window.
 */
const eligible = ({ answered, lastMessageAt }: AnalysedSubject, now: Date): boolean =>
  answered && now.getTime() - lastMessageAt.getTime() <= ANALYTICS_LIMITS.windowDays * 86_400_000;

/**
 * What the card says of a conversation without an analysis: off, or pending while the job can still take it.
 * Undefined (no card) when it never will, or when the status could not be read.
 */
async function waiting(scope: Scope, subject: AnalysedSubject, locale: Locale, words: Words, now: Date): Promise<TranscriptAnalysisProps | undefined> {
  if (subject.test) return undefined;
  const status = await readStatus(scope);
  if (status === null) return undefined;
  if (!status.enabled) {
    return { view: { state: "off" }, ...(scope.kind === "admin" && { settingsHref: ANALYTICS_SETTINGS_HREF }), texts: words.card };
  }
  if (!eligible(subject, now)) return undefined;
  return { view: { state: "pending", minutes: new Intl.NumberFormat(locale).format(status.idleMinutes) }, texts: words.card };
}

/** The transcript's analysis block and the resolution of its header; neither when a read failed. */
export async function transcriptAnalysis(
  scope: Scope,
  subject: AnalysedSubject,
  locale: Locale,
  words: Words,
  now: Date = new Date(),
): Promise<{ resolution?: Resolution; block?: TranscriptAnalysisProps }> {
  const analyses = await readAnalyses(scope, [subject.id]);
  if (analyses === null) return {};
  const found = analyses.get(subject.id);
  if (found === undefined) return { block: await waiting(scope, subject, locale, words, now) };
  return { resolution: found.resolution, block: { view: doneView(found, locale, words), texts: words.card } };
}
