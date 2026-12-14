/** The guide of the header a flow answers with, in the project's repository. */
const GUIDE_URL = "https://github.com/jorgehn98/bubblechat/blob/main/docs/guides/time-saved.md";

export type TimeSavedHintTexts = { text: string; guide: string; newTab: string };

/** Beside a webhook's test, which says what it read: that the flow can report the minutes it saves, and how. */
export function TimeSavedHint({ texts: t, className }: { texts: TimeSavedHintTexts; className?: string }) {
  return (
    <p className={className}>
      {t.text}{" "}
      <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">
        {t.guide}
        <span className="bc-sr-only"> {t.newTab}</span>
      </a>
    </p>
  );
}
