import { listAppearances, type AppearanceSummary } from "@/cores/appearances";
import { listBots, type Bot } from "@/cores/bots";
import { safeErrorCode } from "@/platform/db";
import type { Scope } from "@/platform/domain";

// The cores' page size limit. A caller with more bots (or a bot with more appearances)
// sees the rest named as unknown in the list; the transcript reads its own by id.
const LIMIT = 100;

/** The bots and appearances the caller can see, by id: how the conversations list names them. */
export type Names = { bots: Map<string, Bot>; appearances: Map<string, AppearanceSummary> };

/**
 * One listing of the caller's bots and, in parallel, of each bot's appearances. Names only
 * decorate the list: if a read fails, the list still shows, with every name unknown.
 */
export async function loadNames(scope: Scope): Promise<Names> {
  try {
    const bots = (await listBots(scope, { status: "all", limit: LIMIT })).items;
    const pages = await Promise.all(bots.map((bot) => listAppearances(scope, { botId: bot.id, limit: LIMIT })));
    return {
      bots: new Map(bots.map((bot) => [bot.id, bot])),
      appearances: new Map(pages.flatMap((page) => page.items).map((appearance) => [appearance.id, appearance])),
    };
  } catch (error) {
    console.error(`Reading bot and appearance names failed: ${safeErrorCode(error)}`);
    return { bots: new Map(), appearances: new Map() };
  }
}

type Option = { value: string; label: string };

/** The select's fixed texts and the panel's language, which orders the names. */
export type OptionTexts = { all: string; unknown: string; locale: string };

const sorted = (options: Option[], locale: string): Option[] => {
  const collator = new Intl.Collator(locale);
  return options.toSorted((a, b) => collator.compare(a.label, b.label));
};

/**
 * Keeps a filter the URL already applies selectable: an id with no name here (past the
 * listing's limit, or not visible) stays in the select as unknown, so submitting the form
 * again does not silently drop it.
 */
function withSelected(options: Option[], selected: string | undefined, unknown: string): Option[] {
  return selected === undefined || options.some((o) => o.value === selected) ? options : [...options, { value: selected, label: unknown }];
}

/** "All bots", then every visible bot by name. */
export function botOptions(names: Names, { all, unknown, locale }: OptionTexts, selected?: string): Option[] {
  const options = sorted([...names.bots.values()].map((bot) => ({ value: bot.id, label: bot.name })), locale);
  return [{ value: "", label: all }, ...withSelected(options, selected, unknown)];
}

/**
 * "All appearances", then the selected bot's appearances, or every visible one when no bot
 * is selected. Two appearances with the same name under different bots read "Name · Bot".
 */
export function appearanceOptions(
  names: Names,
  { all, unknown, locale }: OptionTexts,
  botId: string | undefined,
  selected?: string,
): Option[] {
  const shown = [...names.appearances.values()].filter((appearance) => botId === undefined || appearance.botId === botId);
  const counts = new Map<string, number>();
  for (const { name } of shown) counts.set(name, (counts.get(name) ?? 0) + 1);
  const options = shown.map((appearance) => ({
    value: appearance.id,
    label:
      (counts.get(appearance.name) ?? 0) > 1 && names.bots.has(appearance.botId)
        ? `${appearance.name} · ${names.bots.get(appearance.botId)!.name}`
        : appearance.name,
  }));
  return [{ value: "", label: all }, ...withSelected(sorted(options, locale), selected, unknown)];
}
