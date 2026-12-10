import { Button } from "@/ui/controls/Button";
import { Card } from "@/ui/data/Card";
import { Coat } from "@/ui/data/Coat";
import { Kpi, KpiStrip } from "@/ui/data/KpiStrip";
import { Table } from "@/ui/data/Table";
import { Finding } from "@/ui/feedback/Finding";
import { StatusPill } from "@/ui/feedback/StatusPill";
import { BlockHeader } from "@/ui/layout/BlockHeader";
import { PageHeader } from "@/ui/layout/PageHeader";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { cx } from "@/ui/cx";
import seg from "@/ui/controls/segmented.module.css";
import { AppShell } from "@/ui/shell/AppShell";
import type { AppShellProps, NavItem } from "@/ui/shell/AppShell";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";
import Link from "next/link";
import type { ReactNode } from "react";

import { noop } from "../_actions";
import { galleryContext } from "../_context";
import type { SearchParams } from "../_context";
import { GalleryFrame } from "../_frame";
import { euro, sample } from "../_sample";
import styles from "../gallery.module.css";

/** AppShell demo: ?view=client (default) or ?view=admin, with placeholder content. */
export default async function ShellGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui/shell");
  const { t, lang } = ctx;
  const view = ctx.param("view") === "admin" ? "admin" : "client";
  const money = (n: number) => euro(lang, n);
  const s = t.shell;

  const menu = (
    <>
      <ThemeSelect legend={t.menu.theme} labels={t.toolbar.themes} showLegend />
      <LocaleSelect
        label={t.menu.language}
        value={lang}
        options={[
          { locale: "es", label: "ES", href: ctx.href({ lang: "es" }) },
          { locale: "en", label: "EN", href: ctx.href({ lang: "en" }) },
        ]}
      />
    </>
  );

  const common: Pick<AppShellProps, "brand" | "labels"> = {
    brand: { name: sample.instance, accent: ctx.accent },
    labels: s.labels,
  };

  let shell: ReactNode;
  if (view === "client") {
    const icons = ["home", "chat", "contact", "question", "book", "hanger", "receipt"] as const;
    const nav: NavItem[] = s.client.nav.map((label, i) => ({
      href: `#${icons[i]}`,
      label,
      icon: icons[i]!,
      current: i === 0,
      count:
        i === 3
          ? { value: sample.kpis7d.unanswered, tone: "warn", label: s.client.pending(sample.kpis7d.unanswered) }
          : undefined,
    }));
    const mobileTabs = [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.client.tabs[i]! }));
    const k = sample.kpis7d;
    shell = (
      <AppShell
        {...common}
        scope={{ kind: "client", title: sample.client.name, meta: s.client.scopeMeta, coat: sample.client.coat }}
        navLabel={sample.bot}
        nav={nav}
        mobileTabs={mobileTabs}
        user={{ name: sample.viewer, role: s.client.role, menu, signOut: { label: s.signOut, action: noop } }}
      >
        <PageHeader
          title={sample.bot}
          status={<StatusPill tone="ok">{s.client.active}</StatusPill>}
          subtitle={s.client.subtitle}
          aside={
            <ul className={styles.coats} aria-label={s.client.appearances}>
              {sample.appearances.map((a) => (
                <li key={a.domain}>
                  <Coat color={a.coat} size="lg" />
                  <b>{a.name}</b>
                  <span className={styles.dom}>{a.domain}</span>
                  <span className={styles.n}>
                    <strong>{a.conversations30d}</strong> {s.client.in30d}
                  </span>
                </li>
              ))}
            </ul>
          }
        />
        <Finding
          tone="warn"
          label={s.client.findingLabel}
          action={
            <Button variant="primary" href="#question" iconEnd="arrow">
              {s.client.findingAction}
            </Button>
          }
        >
          {s.client.finding}
        </Finding>
        <section aria-labelledby="kpis-client">
          <BlockHeader id="kpis-client" title={s.client.kpisTitle} meta={s.client.kpisMeta} />
          <KpiStrip>
            <Kpi label={t.kpis.conversations} value={k.conversations} main delta={t.kpis.conversationsDelta} />
            <Kpi label={t.kpis.contacts} value={k.contacts} delta={t.kpis.contactsDelta} />
            <Kpi label={s.client.resolvedBy} value={k.resolvedPct} unit="%" delta={s.client.resolvedDelta} />
            <Kpi label={s.client.unanswered} value={k.unanswered} delta={t.kpis.unansweredDelta} deltaTone="warn" />
          </KpiStrip>
        </section>
      </AppShell>
    );
  } else {
    const icons = ["users", "bot", "alert", "shield", "receipt", "plug", "gear"] as const;
    const counts: Array<NavItem["count"]> = [
      undefined,
      { value: sample.totals.bots, tone: "neutral", label: s.admin.bots(sample.totals.bots) },
      { value: sample.totals.errors, tone: "danger", label: s.admin.errors(sample.totals.errors) },
    ];
    const nav: NavItem[] = s.admin.nav.map((label, i) => ({
      href: `#${icons[i]}`,
      label,
      icon: icons[i]!,
      current: i === 0,
      count: counts[i],
    }));
    const mobileTabs = [0, 1, 2, 3].map((i) => ({ ...nav[i]!, label: s.admin.tabs[i]! }));
    const T = sample.totals;
    shell = (
      <AppShell
        {...common}
        scope={{ kind: "instance", title: s.admin.scopeTitle, meta: s.admin.scopeMeta }}
        navLabel={s.admin.navLabel}
        nav={nav}
        mobileTabs={mobileTabs}
        user={{ name: sample.admin, role: s.admin.role, menu, signOut: { label: s.signOut, action: noop } }}
      >
        <PageHeader
          title={s.admin.title}
          subtitle={s.admin.subtitle}
          aside={
            <Button href="#new" icon="plus">
              {s.admin.newClient}
            </Button>
          }
        />
        <Finding
          tone="danger"
          label={s.admin.findingLabel}
          action={
            <Button variant="primary" href="#alert" iconEnd="arrow">
              {s.admin.findingAction}
            </Button>
          }
        >
          {s.admin.finding}
        </Finding>
        <section aria-labelledby="kpis-admin">
          <BlockHeader id="kpis-admin" title={s.admin.kpisTitle} meta={s.admin.kpisMeta} />
          <KpiStrip>
            <Kpi
              label={s.admin.toCharge}
              value={money(T.toDate)}
              main
              delta={s.admin.toChargeDelta(money(T.fees), money(T.toDate - T.fees))}
            />
            <Kpi label={s.admin.projected} value={money(T.projected)} delta={s.admin.projectedDelta} />
            <Kpi label={s.admin.cost} value={money(T.cost)} delta={s.admin.costDelta(money(T.margin))} />
            <Kpi label={s.admin.conversations} value={T.conversations} delta={s.admin.conversationsDelta} />
          </KpiStrip>
        </section>
        <Card title={s.admin.title} aside={s.admin.tableMeta} flush>
          <Table
            caption={s.admin.title}
            captionHidden
            rows={[...sample.clients]}
            rowKey={(c) => c.id}
            columns={[
              {
                key: "client",
                header: t.table.client,
                render: (c) => (
                  <span className={styles.who}>
                    <Coat color={c.coat} size="lg" />
                    <span>
                      <b>{c.name}</b>
                      <small>{c.bots.join(" · ")}</small>
                    </span>
                  </span>
                ),
              },
              { key: "bots", header: t.table.bots, numeric: true, render: (c) => c.bots.length },
              { key: "conv", header: t.table.conversations, numeric: true, render: (c) => c.conversations },
              { key: "toDate", header: t.table.toDate, numeric: true, emphasis: true, render: (c) => money(c.toDate) },
              { key: "projected", header: t.table.projected, numeric: true, render: (c) => money(c.projected) },
              {
                key: "errors",
                header: t.table.errors,
                render: (c) => (c.errors ? <StatusPill tone="danger">{t.table.errorsPill(c.errors)}</StatusPill> : "0"),
              },
            ]}
            total={{
              client: t.table.total,
              bots: T.bots,
              conv: T.conversations,
              toDate: money(T.toDate),
              projected: money(T.projected),
              errors: T.errors,
            }}
          />
        </Card>
      </AppShell>
    );
  }

  return (
    <GalleryFrame ctx={ctx}>
      <nav aria-label={s.views.client} className={styles.views}>
        <span className={seg.options}>
          {(["client", "admin"] as const).map((v) => (
            <Link
              key={v}
              href={ctx.href({ view: v })}
              aria-current={v === view ? "page" : undefined}
              className={cx(seg.option, v === view && seg.current)}
            >
              {s.views[v]}
            </Link>
          ))}
        </span>
      </nav>
      {shell}
    </GalleryFrame>
  );
}
