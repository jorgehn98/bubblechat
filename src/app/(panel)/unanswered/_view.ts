import type { UnansweredQuestion } from "@/cores/analytics";
import { plural, type Locale, type Messages } from "@/platform/i18n";
import { fill } from "@/ui/templates/fill";
import type { UnansweredRow, UnansweredTemplateProps, UnansweredView } from "@/ui/templates/unanswered/UnansweredTemplate";

import { addMonths, capitalize, monthYear, pickMonth } from "../_billing/format";
import { ANALYTICS_SETTINGS_HREF } from "../conversations/_analysis";
import { withoutInvisible } from "../conversations/_view";
import { documentsHref } from "../knowledge/_view";

/** The page of a bot's unanswered questions in a month (`YYYY-MM`). */
export const unansweredHref = (botId: string, month: string): string => `/unanswered?${new URLSearchParams({ bot: botId, month })}`;

/**
 * A question as one line of plain text. It is a model's text, which a visitor can induce: without the control and format
 * characters (bidi overrides...) that would reorder what is read, here or in the knowledge text it starts.
 */
export const questionText = (text: string): string => withoutInvisible(text, true).replace(/\s+/g, " ").trim();

/** The most questions the page asks the core for. */
export const QUESTIONS_LIMIT = 50;

/** The instants of a UTC month named by its first day: `from` included, `to` excluded. */
export const monthRange = (month: string): { from: Date; to: Date } => ({
  from: new Date(`${month}T00:00:00Z`),
  to: new Date(`${addMonths(month, 1)}T00:00:00Z`),
});

/** The template's props. `questions` and `status` are null when they could not be read. */
export function unansweredProps({
  locale,
  m,
  admin,
  bot,
  options,
  requestedMonth,
  today,
  questions,
  status,
}: {
  locale: Locale;
  m: Messages;
  admin: boolean;
  bot: { id: string; name: string };
  /** The bots a client user picks from; the admin comes from one bot's page and has none. */
  options: Array<{ value: string; label: string }>;
  /** `?month=` as it came. */
  requestedMonth: string | undefined;
  today: string;
  questions: UnansweredQuestion[] | null;
  status: { enabled: boolean } | null;
}): UnansweredTemplateProps {
  const u = m.unanswered;
  const { month, value, options: months } = pickMonth(locale, requestedMonth, today);
  const name = { bot: bot.name };
  // Same style as the conversation list's.
  const when = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  // The column already says what the figure counts, as in the gallery.
  const number = new Intl.NumberFormat(locale);

  const row = ({ question, conversations, lastAskedAt, conversationId, index }: UnansweredQuestion): UnansweredRow => ({
    id: `${conversationId}:${index}`,
    question: questionText(question),
    conversations: number.format(conversations),
    lastAsked: when.format(lastAskedAt),
    dateTime: lastAskedAt.toISOString(),
    conversationHref: `/conversations/${conversationId}`,
    // The question travels as where it is, never as its words: URLs end up in logs and histories.
    addHref: documentsHref(bot.id, { question: conversationId, n: String(index) }),
  });
  // A question made only of invisible characters leaves nothing to read or to answer.
  const rows = (questions ?? []).map(row).filter(({ question }) => question !== "");
  const listMeta = rows.length === QUESTIONS_LIMIT ? fill(u.mostAsked, { count: number.format(rows.length) }) : plural(locale, u.questions, rows.length);

  let view: UnansweredView;
  if (questions === null) view = { state: "error", retryHref: unansweredHref(bot.id, value) };
  // What was analysed before analytics was switched off is still listed.
  else if (rows.length === 0 && status?.enabled === false) view = { state: "off", ...(admin && { settingsHref: ANALYTICS_SETTINGS_HREF }) };
  else view = { state: "ready", rows };

  return {
    ...(admin && { back: { href: `/bots/${bot.id}`, label: bot.name } }),
    title: u.title,
    subtitle: `${capitalize(locale, monthYear(locale, month))} · ${bot.name}`,
    ...(!admin && { bots: { label: u.bot, name: "bot", options, value: bot.id } }),
    // One GET form: a client's bot select travels with the month; the admin's bot goes hidden.
    month: { value, options: months, action: "/unanswered", ...(admin && { hidden: { bot: bot.id } }) },
    view,
    // An empty list says so in its own words; "0 preguntas" beside the title would only repeat it.
    ...(view.state === "ready" && rows.length > 0 && { listMeta }),
    emptyAction: { href: documentsHref(bot.id), label: fill(u.emptyAction, name) },
    admin,
    texts: {
      ...u.texts,
      note: fill(u.texts.note, name),
      empty: fill(u.texts.empty, name),
      // No last good list is kept, so this one is never read.
      errorLast: u.texts.error,
      // The link to the settings is the admin's: a client user's page does not get its words either.
      offSettings: admin ? u.texts.offSettings : "",
    },
  };
}
