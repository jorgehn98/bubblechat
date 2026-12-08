// Gallery chrome shared by writer A's template pages (not product UI).
import Link from "next/link";
import type { ReactNode } from "react";

import seg from "@/ui/controls/segmented.module.css";
import { cx } from "@/ui/cx";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { AppShell } from "@/ui/shell/AppShell";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";

import type { GalleryContext } from "../_context";
import { sample } from "../_sample";
import styles from "../gallery.module.css";
import { adminNav } from "./_nav";

/**
 * This page with the gallery parameters and `?state=`. The gallery's own
 * `ctx.href` keeps lang, theme, accent and view but not state, so the
 * toolbar links go back to the default state.
 */
export function stateHref(
  ctx: GalleryContext,
  state: string | undefined,
  changes: Parameters<GalleryContext["href"]>[0] = {},
): string {
  const [path = "", query = ""] = ctx.href(changes).split("?");
  const params = new URLSearchParams(query);
  if (state) params.set("state", state);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}

/** The `?state=` value if it is one of `states`, else the first one. */
export function pickState<S extends string>(ctx: GalleryContext, states: readonly S[]): S {
  const value = ctx.param("state");
  return states.find((s) => s === value) ?? states[0]!;
}

export function StateLinks<S extends string>({
  ctx,
  label,
  states,
  current,
}: {
  ctx: GalleryContext;
  label: string;
  states: ReadonlyArray<readonly [S, string]>;
  current: S;
}) {
  return (
    <nav aria-label={label} className={styles.views}>
      <span className={seg.options}>
        {states.map(([id, text], i) => (
          <Link
            key={id}
            href={stateHref(ctx, i === 0 ? undefined : id)}
            aria-current={id === current ? "page" : undefined}
            className={cx(seg.option, id === current && seg.current)}
          >
            {text}
          </Link>
        ))}
      </span>
    </nav>
  );
}

/** Locale options that keep the current state. */
export function localeOptions(ctx: GalleryContext, state: string | undefined, long = false) {
  return (["es", "en"] as const).map((locale) => ({
    locale,
    label: long ? (locale === "es" ? "Español" : "English") : locale.toUpperCase(),
    href: stateHref(ctx, state, { lang: locale }),
  }));
}

/** AppShell in the admin view, with "current" marking the nav item. */
export function AdminShell({
  ctx,
  state,
  current,
  children,
}: {
  ctx: GalleryContext;
  state: string | undefined;
  current: number;
  children: ReactNode;
}) {
  const { t } = ctx;
  const s = t.shell;
  const { nav, mobileTabs } = adminNav(ctx, current);
  return (
    <AppShell
      brand={{ name: sample.instance, accent: ctx.accent }}
      labels={s.labels}
      scope={{ kind: "instance", title: s.admin.scopeTitle, meta: s.admin.scopeMeta }}
      navLabel={s.admin.navLabel}
      nav={nav}
      mobileTabs={mobileTabs}
      user={{
        name: sample.admin,
        role: s.admin.role,
        menu: (
          <>
            <ThemeSelect legend={t.menu.theme} labels={t.toolbar.themes} showLegend />
            <LocaleSelect label={t.menu.language} value={ctx.lang} options={localeOptions(ctx, state)} />
          </>
        ),
        signOut: { label: s.signOut },
      }}
    >
      {children}
    </AppShell>
  );
}
