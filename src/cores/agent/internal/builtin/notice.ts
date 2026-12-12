import { contactNotice } from "@/cores/appearances";
import { isVisitorLanguage, type VisitorLanguage } from "@/platform/i18n/visitor-languages";

/** The most text `models` lets a tool add to the answer; one longer is dropped whole, so the notice must stay under it. */
const MAX_APPEND_CHARS = 4000;

/** The label of the privacy link, fixed per visitor language: the notice text is the admin's, this is not. */
const PRIVACY_LABEL: Readonly<Record<VisitorLanguage, string>> = {
  es: "Política de privacidad",
  en: "Privacy policy",
  fr: "Politique de confidentialité",
  pt: "Política de privacidade",
  de: "Datenschutzerklärung",
  it: "Informativa sulla privacy",
};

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
  const withLink = `${italic} [${PRIVACY_LABEL[isVisitorLanguage(language) ? language : "en"]}](${href})`;
  // `models` drops an addition over its limit whole, and the notice must not be lost for a long link.
  return withLink.length <= MAX_APPEND_CHARS ? withLink : italic;
}

/** The notice of an appearance, formatted for the visitor; throws if the appearance is gone. */
export async function noticeFor(appearanceId: string, language: string): Promise<string> {
  const notice = await contactNotice(appearanceId, language);
  if (notice === null) throw new Error("appearance_missing");
  return formatNotice(notice, notice.language);
}

/**
 * The contact notice of one turn, shared by every tool that needs it before it acts (`save_contact`, and an
 * external tool with personal data): the state that tells whether this turn added the notice to the answer. It
 * never marks anything; `agent` marks the conversation once the stored answer holds `appended()` (AGT-D13).
 * Built per turn, and only when some tool of the turn needs it.
 */
export interface NoticeGate {
  /** Whether the notice was shown in an earlier turn (read once, when the turn's tools were built). */
  readonly shownBefore: boolean;
  /**
   * Whether the notice was shown before this turn and, if not, the text to add: only to the first caller of the
   * turn, which decides after the text is read and with no await between the check and the claim, so calls in
   * parallel add it once. The text is read before claiming, so a notice that cannot be read is never claimed.
   */
  claim(): Promise<{ before: boolean; appendText?: string }>;
  /** The exact notice a tool of this turn added to the answer, if one did. */
  appended(): string | undefined;
}

export function createNoticeGate({ appearanceId, language, shownBefore }: { appearanceId: string; language: string; shownBefore: boolean }): NoticeGate {
  let reading: Promise<string> | undefined;
  let appended: string | undefined;
  return {
    shownBefore,
    async claim() {
      if (shownBefore) return { before: true };
      reading ??= noticeFor(appearanceId, language).catch((error: unknown) => {
        reading = undefined;
        throw error;
      });
      const text = await reading;
      if (appended !== undefined) return { before: false };
      appended = text;
      return { before: false, appendText: text };
    },
    appended: () => appended,
  };
}
