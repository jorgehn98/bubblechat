import { contactNotice } from "@/cores/appearances";

/** The most text `models` lets a tool add to the answer; one longer is dropped whole, so the notice must stay under it. */
const MAX_APPEND_CHARS = 4000;

/** The label of the privacy link, fixed per language: the notice text is the admin's, this is not. */
const PRIVACY_LABEL = { es: "Política de privacidad", en: "Privacy policy" } as const;

/** Characters a link would break on in the widget's renderer, which has no backslash escapes. */
const LINK_BREAKERS = /[()']/g;

/**
 * The notice as the widget's Markdown renders it: the admin's text in italics, then, if the appearance has
 * one, a link to its privacy page. The renderer has no escapes and italics end at the next `*`, so every
 * `*` of the text becomes the look-alike `∗` (U+2217), and line breaks become spaces (italics never span
 * lines); other markup inside, such as a code span or a link, still renders inside the italics. Built only
 * from the admin's text and fixed templates (AGT-D8).
 */
export function formatNotice(notice: { text: string; privacyUrl?: string | undefined }, language: string): string {
  const italic = `*${notice.text.replaceAll("*", "\u2217").replace(/\s+/g, " ").trim()}*`;
  if (notice.privacyUrl === undefined) return italic;
  const href = notice.privacyUrl.replace(LINK_BREAKERS, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const withLink = `${italic} [${PRIVACY_LABEL[language === "es" ? "es" : "en"]}](${href})`;
  // `models` drops an addition over its limit whole, and the notice must not be lost for a long link.
  return withLink.length <= MAX_APPEND_CHARS ? withLink : italic;
}

/** The notice of an appearance, formatted for the visitor; throws if the appearance is gone. */
export async function noticeFor(appearanceId: string, language: string): Promise<string> {
  const notice = await contactNotice(appearanceId, language);
  if (notice === null) throw new Error("appearance_missing");
  return formatNotice(notice, notice.language);
}
