import Link from "next/link";
import type { ReactNode } from "react";

import seg from "@/ui/controls/segmented.module.css";
import { cx } from "@/ui/cx";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { AppShell } from "@/ui/shell/AppShell";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";

import type { GalleryContext } from "../_context";
import { GalleryFrame } from "../_frame";
import { sample } from "../_sample";
import styles from "../gallery.module.css";
import { navFor } from "./_nav-b";
import type { Role } from "./_nav-b";

/** A gallery URL that keeps lang/theme/accent and sets ?state= (not kept by galleryContext). */
export function stateHref(
  ctx: GalleryContext,
  state: string | undefined,
  path?: string,
  changes: Parameters<GalleryContext["href"]>[0] = {},
): string {
  const base = ctx.href(changes, path);
  return state ? `${base}${base.includes("?") ? "&" : "?"}state=${state}` : base;
}

/** The current ?state=, or the first allowed one. */
export function pickState<S extends string>(ctx: GalleryContext, states: readonly S[]): S {
  const value = ctx.param("state");
  return states.find((s) => s === value) ?? states[0]!;
}

type ShellBProps = {
  ctx: GalleryContext;
  role: Role;
  /** Nav key marked as current. */
  current: string;
  /** State switcher shown above the shell. */
  states: { label: string; items: Array<{ key: string; label: string }>; current: string };
  children: ReactNode;
};

/** GalleryFrame + state links + AppShell with the admin or client navigation. */
export function ShellB({ ctx, role, current, states, children }: ShellBProps) {
  const { t, lang } = ctx;
  const s = t.shell;
  const { nav, mobileTabs } = navFor(role, lang, current, (path, state) => stateHref(ctx, state, path));
  const menu = (
    <>
      <ThemeSelect legend={t.menu.theme} labels={t.toolbar.themes} showLegend />
      <LocaleSelect
        label={t.menu.language}
        value={lang}
        options={[
          { locale: "es", label: "ES", href: stateHref(ctx, states.current, undefined, { lang: "es" }) },
          { locale: "en", label: "EN", href: stateHref(ctx, states.current, undefined, { lang: "en" }) },
        ]}
      />
    </>
  );

  return (
    <GalleryFrame ctx={ctx}>
      <nav aria-label={states.label} className={styles.views}>
        <span className={seg.options}>
          {states.items.map((item) => (
            <Link
              key={item.key}
              href={stateHref(ctx, item.key)}
              aria-current={item.key === states.current ? "page" : undefined}
              className={cx(seg.option, item.key === states.current && seg.current)}
            >
              {item.label}
            </Link>
          ))}
        </span>
      </nav>
      <AppShell
        brand={{ name: sample.instance, accent: ctx.accent }}
        labels={s.labels}
        scope={
          role === "admin"
            ? { kind: "instance", title: s.admin.scopeTitle, meta: s.admin.scopeMeta }
            : { kind: "client", title: sample.client.name, meta: s.client.scopeMeta, coat: sample.client.coat }
        }
        navLabel={role === "admin" ? s.admin.navLabel : sample.bot}
        nav={nav}
        mobileTabs={mobileTabs}
        user={{
          name: role === "admin" ? sample.admin : sample.viewer,
          role: role === "admin" ? s.admin.role : s.client.role,
          menu,
          signOut: { label: s.signOut },
        }}
      >
        {children}
      </AppShell>
    </GalleryFrame>
  );
}
