import type { ReactNode } from "react";

import { accentStyle } from "../../brand/accent";
import { Lockup } from "../../brand/Lockup";
import { Button } from "../../controls/Button";
import { LocaleSelect } from "../../locale/LocaleSelect";
import type { Locale } from "../../locale/LocaleSelect";
import type { ThemePreference } from "../../theme/theme";
import { ThemeSelect } from "../../theme/ThemeSelect";
import styles from "./auth.module.css";

export type AuthLayoutProps = {
  /** Instance branding (white label). `accent` is validated before it reaches the style. */
  brand: { name: string; logoUrl?: string; accent?: string };
  /** Needs a ThemeController above (the panel layout has one). */
  theme: { legend: string; labels: Record<ThemePreference, string> };
  locale: { label: string; value: Locale; options: Array<{ locale: Locale; label: string; href: string }> };
  /** The AGPL source link (`/source`). */
  source: { href: string; label: string };
  children: ReactNode;
};

/**
 * Full page for the screens outside the shell (login and the mandatory
 * password change): the instance lockup, one sheet, and the theme, language
 * and source-code links under it.
 */
export function AuthLayout({ brand, theme, locale, source, children }: AuthLayoutProps) {
  return (
    <div className={styles.page} data-bc-accent="" style={accentStyle(brand.accent)}>
      <main className={styles.main}>
        <Lockup name={brand.name} logoUrl={brand.logoUrl} markSize={32} className={styles.lockup} />
        <div className={styles.sheet}>{children}</div>
      </main>
      <footer className={styles.foot}>
        <div className={styles.prefs}>
          <ThemeSelect legend={theme.legend} labels={theme.labels} />
          <LocaleSelect label={locale.label} value={locale.value} options={locale.options} />
        </div>
        <Button variant="ink" href={source.href}>
          {source.label}
        </Button>
      </footer>
    </div>
  );
}
