import type { ReactNode } from "react";

import seg from "@/ui/controls/segmented.module.css";
import { Lockup } from "@/ui/brand/Lockup";
import { cx } from "@/ui/cx";
import { Coat } from "@/ui/data/Coat";
import { Toaster } from "@/ui/feedback/Toaster";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { ThemeController } from "@/ui/theme/ThemeController";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";
import Link from "next/link";

import type { GalleryContext } from "./_context";
import { ThemeScope } from "./_scope";
import styles from "./gallery.module.css";

/** Gallery chrome (not product UI): theme, language and accent controls. */
export function GalleryFrame({ ctx, children }: { ctx: GalleryContext; children: ReactNode }) {
  const { t } = ctx;
  return (
    // Keyed so a forced ?theme= remounts it with the new preference.
    <ThemeController
      key={ctx.theme.preference}
      preference={ctx.theme.preference}
      resolved={ctx.theme.resolved}
      // The gallery is development-only (404 in production), so it never runs over https.
      secureCookies={false}
    >
      <ThemeScope accent={ctx.accent} lang={ctx.lang} className={styles.frame} tablet={ctx.param("tablet") !== "off"}>
        <Toaster closeLabel={t.toast.close}>
          <header className={styles.toolbar}>
            <Link href={ctx.href({ view: undefined }, "/dev/ui")} className={styles.home}>
              <Lockup name="BubbleChat" markSize={28} />
            </Link>
            <p className={styles.toolbarTitle}>
              <b>{t.toolbar.title}</b> · {t.toolbar.subtitle}
            </p>
            <div className={styles.controls}>
              <ThemeSelect legend={t.toolbar.theme} labels={t.toolbar.themes} showLegend />
              <LocaleSelect
                label={t.toolbar.language}
                value={ctx.lang}
                options={[
                  { locale: "es", label: "ES", href: ctx.href({ lang: "es" }) },
                  { locale: "en", label: "EN", href: ctx.href({ lang: "en" }) },
                ]}
              />
              <nav aria-label={t.toolbar.accent} className={seg.group}>
                <span className={seg.options}>
                  {t.toolbar.accents.map(([hex, label]) => (
                    <Link
                      key={hex}
                      href={ctx.href({ accent: hex })}
                      aria-current={hex === ctx.accent ? "true" : undefined}
                      className={cx(seg.option, hex === ctx.accent && seg.current)}
                    >
                      <Coat color={hex} />
                      {label}
                    </Link>
                  ))}
                </span>
              </nav>
            </div>
          </header>
          {children}
        </Toaster>
      </ThemeScope>
    </ThemeController>
  );
}
