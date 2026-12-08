import seg from "../controls/segmented.module.css";
import { cx } from "../cx";

export type Locale = "es" | "en";

type LocaleSelectProps = {
  /** Accessible name of the group, e.g. "Idioma". */
  label: string;
  value: Locale;
  /** Each option links to wherever the caller switches language (query, route handler…). */
  options: Array<{ locale: Locale; label: string; href: string }>;
};

/**
 * es / en switch as links; no client state. Plain anchors, not next/link: a Link would
 * prefetch the switch (which may set a cookie) just by being on screen, and a full
 * navigation re-renders the whole document in the new language, `<html lang>` included.
 */
export function LocaleSelect({ label, value, options }: LocaleSelectProps) {
  return (
    <nav aria-label={label} className={seg.group}>
      <span className={seg.options}>
        {options.map((option) => (
          <a
            key={option.locale}
            href={option.href}
            hrefLang={option.locale}
            lang={option.locale}
            aria-current={option.locale === value ? "true" : undefined}
            className={cx(seg.option, option.locale === value && seg.current)}
          >
            {option.label}
          </a>
        ))}
      </span>
    </nav>
  );
}