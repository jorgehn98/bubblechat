import Link from "next/link";
import type { ReactNode } from "react";

import { Lockup } from "@/ui/brand/Lockup";
import { Mark } from "@/ui/brand/Mark";
import { Button } from "@/ui/controls/Button";
import { Checkbox } from "@/ui/controls/Checkbox";
import { Field } from "@/ui/controls/Field";
import { Input } from "@/ui/controls/Input";
import { Select } from "@/ui/controls/Select";
import { Switch } from "@/ui/controls/Switch";
import { Textarea } from "@/ui/controls/Textarea";
import { Card } from "@/ui/data/Card";
import { Coat } from "@/ui/data/Coat";
import { Kpi, KpiStrip } from "@/ui/data/KpiStrip";
import { Pagination } from "@/ui/data/Pagination";
import { Table } from "@/ui/data/Table";
import type { Column } from "@/ui/data/Table";
import { ConfirmDialog } from "@/ui/feedback/ConfirmDialog";
import { Count } from "@/ui/feedback/Count";
import { EmptyState } from "@/ui/feedback/EmptyState";
import { Finding } from "@/ui/feedback/Finding";
import { InlineAlert } from "@/ui/feedback/InlineAlert";
import { Skeleton } from "@/ui/feedback/Skeleton";
import { Spinner } from "@/ui/feedback/Spinner";
import { StatusPill } from "@/ui/feedback/StatusPill";
import { LocaleSelect } from "@/ui/locale/LocaleSelect";
import { LinkTabs } from "@/ui/navigation/LinkTabs";
import { Tabs } from "@/ui/navigation/Tabs";
import { UserMenu } from "@/ui/navigation/UserMenu";
import { ThemeSelect } from "@/ui/theme/ThemeSelect";

import { galleryContext } from "./_context";
import type { SearchParams } from "./_context";
import { ContrastTable, ToastDemo } from "./_demos";
import { GalleryFrame } from "./_frame";
import { galleryPages } from "./_pages";
import { euro, sample } from "./_sample";
import type { SampleClient } from "./_sample";
import styles from "./gallery.module.css";

export default async function ComponentsGallery({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await galleryContext(searchParams, "/dev/ui");
  const { t, lang } = ctx;
  const money = (n: number) => euro(lang, n);

  const variants = [
    ["primary", t.buttons.rows.primary, styles.primaryHover, styles.focusInk],
    ["secondary", t.buttons.rows.secondary, styles.secondaryHover, styles.focusRing],
    ["danger", t.buttons.rows.danger, styles.dangerHover, styles.focusRing],
  ] as const;

  const rowItems = [
    { id: "a", name: sample.client.name, coat: sample.client.coat, amount: 104.37 as number | null },
    { id: "b", name: t.rows.hover, coat: "#0f766e", amount: 87.14 },
    { id: "c", name: t.rows.selected, coat: "#4338ca", amount: 127.16 },
    { id: "d", name: t.rows.missing, coat: "#b45309", amount: null },
  ];

  const clientColumns: Array<Column<SampleClient>> = [
    {
      key: "client",
      header: t.table.client,
      skeleton: "70%",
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
    { key: "conversations", header: t.table.conversations, numeric: true, render: (c) => c.conversations },
    { key: "toDate", header: t.table.toDate, numeric: true, emphasis: true, render: (c) => money(c.toDate) },
    { key: "projected", header: t.table.projected, numeric: true, render: (c) => money(c.projected) },
    {
      key: "errors",
      header: t.table.errors,
      render: (c) => (c.errors ? <StatusPill tone="danger">{t.table.errorsPill(c.errors)}</StatusPill> : "0"),
    },
  ];

  return (
    <GalleryFrame ctx={ctx}>
      <nav aria-label={t.index.title}>
        <div className={styles.cap}>
          <h2>{t.index.title}</h2>
        </div>
        <ul className={styles.index}>
          {galleryPages.map((p) => (
            <li key={p.href}>
              {p.ready ? (
                <Link href={ctx.href({}, p.href)}>{p.title[lang]}</Link>
              ) : (
                <span>
                  {p.title[lang]} ({t.index.pending})
                </span>
              )}
            </li>
          ))}
        </ul>
      </nav>

      <div className={styles.cap}>
        <h1>{t.sheet.title}</h1>
        <p>{t.sheet.lead}</p>
      </div>

      <div className={styles.sheetGrid}>
        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.buttons.title}</h2>
          <p>{t.buttons.lead}</p>
          <div className={styles.states}>
            <span />
            {t.buttons.states.map((s) => (
              <span key={s} className={styles.sl}>
                {s}
              </span>
            ))}
            {variants.map(([variant, label, hover, focus]) => (
              <Row key={variant} label={label}>
                <Button variant={variant}>{t.buttons.save}</Button>
                <Button variant={variant} className={hover}>
                  {t.buttons.save}
                </Button>
                <Button variant={variant} className={focus}>
                  {t.buttons.save}
                </Button>
                <Button variant={variant} disabled>
                  {t.buttons.save}
                </Button>
              </Row>
            ))}
          </div>
          <div className={styles.row}>
            <Button variant="primary" loading loadingLabel={t.buttons.saving}>
              {t.buttons.save}
            </Button>
            <Button size="sm" icon="plus">
              {t.buttons.compact}
            </Button>
            <Button variant="ink" href="#" iconEnd="arrow">
              {t.buttons.ink}
            </Button>
            <Button variant="ink" href="#" iconEnd="arrow" className={styles.inkHover}>
              {t.buttons.inkHover}
            </Button>
          </div>
          <div className={styles.row}>
            <Button disabled disabledReason={t.buttons.feeReason}>
              {t.buttons.fee}
            </Button>
          </div>
        </section>

        <section className={styles.spec}>
          <h2>{t.pills.title}</h2>
          <p>{t.pills.lead}</p>
          <div className={styles.row}>
            {t.pills.items.map(([tone, label]) => (
              <StatusPill key={label} tone={tone}>
                {label}
              </StatusPill>
            ))}
          </div>
          <div>
            <p className={styles.stCap}>{t.pills.coatsCaption}</p>
            <div className={styles.swatches}>
              {t.pills.coats.map(([color, label]) => (
                <figure key={label}>
                  <Coat color={color} size="lg" />
                  {label}
                </figure>
              ))}
              <figure>
                <Coat color="#6b21a8" />
                {t.pills.small}
              </figure>
            </div>
            <p className={styles.meta}>{t.pills.coatNote}</p>
          </div>
          <div>
            <p className={styles.stCap}>{t.pills.countsCaption}</p>
            <div className={styles.row}>
              <Count value={2} tone="warn" label={`2 ${t.pills.pending}`} />
              <span className={styles.meta}>{t.pills.pending}</span>
              <Count value={3} tone="danger" label={`3 ${t.pills.errors}`} />
              <span className={styles.meta}>{t.pills.errors}</span>
              <Count value={7} />
              <span className={styles.meta}>{t.pills.neutral}</span>
            </div>
          </div>
        </section>

        <section className={styles.spec}>
          <h2>{t.fields.title}</h2>
          <p>{t.fields.lead}</p>
          <div className={styles.fields}>
            <Field label={t.fields.botName}>{(p) => <Input {...p} placeholder={t.fields.botPlaceholder} />}</Field>
            <Field label={t.fields.focus}>{(p) => <Input {...p} defaultValue="Faro" className={styles.inputFocus} />}</Field>
            <Field label={t.fields.domain} error={t.fields.domainError}>
              {(p) => <Input {...p} defaultValue="ciclosalameda" />}
            </Field>
            <Field label={t.fields.fee} help={t.fields.feeHelp}>
              {(p) => <Input {...p} defaultValue={money(100)} disabled />}
            </Field>
          </div>
          <Field label={t.fields.welcome}>{(p) => <Textarea {...p} defaultValue={t.fields.welcomeValue} />}</Field>
          <Field label={t.fields.widgetTheme}>
            {(p) => (
              <Select {...p} defaultValue="light">
                {["light", "dark", "visitor"].map((value, i) => (
                  <option key={value} value={value}>
                    {t.fields.widgetThemes[i]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Checkbox label={t.fields.notify} description={t.fields.notifyHelp} defaultChecked />
          <Switch label={t.fields.active} description={t.fields.activeHelp} defaultChecked />
        </section>

        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.finding.title}</h2>
          <p>{t.finding.lead}</p>
          <Finding
            tone="warn"
            label={t.finding.warn[0]}
            action={
              <Button variant="primary" size="sm" href="#">
                {t.finding.warn[2]}
              </Button>
            }
          >
            {t.finding.warn[1]}
          </Finding>
          <Finding
            tone="danger"
            label={t.finding.danger[0]}
            action={
              <Button size="sm" href="#">
                {t.finding.danger[2]}
              </Button>
            }
          >
            {t.finding.danger[1]}
          </Finding>
          <Finding tone="calm" label={t.finding.calm[0]}>
            {t.finding.calm[1]}
          </Finding>
        </section>

        <section className={`${styles.spec} ${styles.full}`}>
          <h2>{t.kpis.title}</h2>
          <p>{t.kpis.lead}</p>
          <KpiStrip>
            <Kpi label={t.kpis.conversations} value={14} main delta={t.kpis.conversationsDelta} />
            <Kpi label={t.kpis.contacts} value={3} delta={t.kpis.contactsDelta} />
            <Kpi label={t.kpis.resolved} value={79} unit="%" delta={t.kpis.resolvedDelta} />
            <Kpi label={t.kpis.unanswered} value={2} delta={t.kpis.unansweredDelta} deltaTone="warn" />
          </KpiStrip>
          <KpiStrip busy>
            <Kpi label={t.kpis.conversations} main loading skeleton={{ value: "1.5em", delta: "60%" }} />
            <Kpi label={t.kpis.contacts} loading skeleton={{ value: "1ch", delta: "40%" }} />
            <Kpi label={t.kpis.resolved} loading skeleton={{ value: "2em", delta: "50%" }} />
            <Kpi label={t.kpis.unanswered} loading skeleton={{ value: "1ch", delta: "55%" }} />
          </KpiStrip>
        </section>

        <section className={styles.spec}>
          <h2>{t.lists.emptyTitle}</h2>
          <p>{t.lists.emptyLead}</p>
          <Card title={t.lists.contacts} headingLevel={3} aside={t.lists.contactsMeta} flush>
            <EmptyState
              action={
                <Button variant="ink" href="#" iconEnd="arrow">
                  {t.lists.emptyAction}
                </Button>
              }
            >
              {t.lists.emptyText}
            </EmptyState>
          </Card>
        </section>

        <section className={styles.spec}>
          <h2>{t.lists.loadingTitle}</h2>
          <p>{t.lists.loadingLead}</p>
          <Card title={t.lists.conversations} headingLevel={3} aside={<Skeleton width="4ch" />} flush busy>
            <div className={styles.skRow}>
              <Skeleton width="80%" />
              <span className={styles.skLines}>
                <Skeleton width="90%" />
                <Skeleton width="60%" />
              </span>
            </div>
            <div className={styles.listPad}>
              <InlineAlert
                tone="danger"
                action={
                  <Button size="sm" icon="refresh">
                    {t.lists.retry}
                  </Button>
                }
              >
                {t.lists.error}
              </InlineAlert>
            </div>
          </Card>
        </section>

        <section className={styles.spec}>
          <h2>{t.rows.title}</h2>
          <p>{t.rows.lead}</p>
          <Table
            caption={t.rows.caption}
            captionHidden
            rows={rowItems}
            rowKey={(r) => r.id}
            selectedKey="c"
            rowClassName={(r) => (r.id === "b" ? styles.rowHover : undefined)}
            missingLabel={t.rows.missing}
            columns={[
              {
                key: "client",
                header: t.rows.client,
                render: (r) => (
                  <span className={styles.who}>
                    <Coat color={r.coat} />
                    <b>{r.name}</b>
                  </span>
                ),
              },
              {
                key: "amount",
                header: t.rows.toDate,
                numeric: true,
                emphasis: true,
                render: (r) => (r.amount === null ? null : money(r.amount)),
              },
            ]}
          />
        </section>

        <section className={`${styles.spec} ${styles.full}`}>
          <h2>{t.table.title}</h2>
          <p>{t.table.lead}</p>
          <Card
            title={t.table.caption}
            headingLevel={3}
            aside={t.shell.admin.tableMeta}
            flush
            footer={
              <Pagination
                label={t.table.pages}
                status={t.table.status}
                previous={{ label: t.table.previous, disabled: true }}
                next={{ label: t.table.next, href: "#" }}
              />
            }
          >
            <Table
              caption={t.table.caption}
              captionHidden
              columns={clientColumns}
              rows={[...sample.clients]}
              rowKey={(c) => c.id}
              total={{
                client: t.table.total,
                bots: sample.totals.bots,
                conversations: sample.totals.conversations,
                toDate: money(sample.totals.toDate),
                projected: money(sample.totals.projected),
                errors: sample.totals.errors,
              }}
            />
          </Card>
        </section>

        <section className={styles.spec}>
          <h2>{t.table.emptyTitle}</h2>
          <Table
            caption={t.table.caption}
            captionHidden
            columns={clientColumns.slice(0, 3)}
            rows={[]}
            rowKey={(c) => c.id}
            empty={
              <EmptyState
                action={
                  <Button size="sm" icon="plus" href="#">
                    {t.table.emptyAction}
                  </Button>
                }
              >
                {t.table.emptyText}
              </EmptyState>
            }
          />
        </section>

        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.table.loadingTitle}</h2>
          <Table caption={t.table.caption} captionHidden columns={clientColumns} rows={[]} rowKey={(c) => c.id} loading loadingRows={2} />
        </section>

        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.alerts.title}</h2>
          <p>{t.alerts.lead}</p>
          <InlineAlert tone="info">{t.alerts.info}</InlineAlert>
          <InlineAlert tone="success">{t.alerts.success}</InlineAlert>
          <InlineAlert tone="warn">{t.alerts.warn}</InlineAlert>
          <InlineAlert
            tone="danger"
            action={
              <Button size="sm" icon="refresh">
                {t.alerts.retry}
              </Button>
            }
          >
            {t.alerts.danger}
          </InlineAlert>
        </section>

        <section className={styles.spec}>
          <h2>{t.overlays.title}</h2>
          <p>{t.overlays.lead}</p>
          <ToastDemo
            ok={t.overlays.toastOk}
            okMessage={t.overlays.toastOkMessage}
            error={t.overlays.toastError}
            errorMessage={t.overlays.toastErrorMessage}
          />
          <div className={styles.row}>
            <ConfirmDialog
              trigger={{ label: t.overlays.delete, variant: "danger" }}
              title={t.overlays.deleteTitle}
              description={t.overlays.deleteText}
              confirmLabel={t.overlays.deleteConfirm}
              cancelLabel={t.overlays.cancel}
              destructive
            />
          </div>
        </section>

        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.tabs.title}</h2>
          <p>{t.tabs.lead}</p>
          <Tabs
            label={t.tabs.label}
            tabs={t.tabs.items.map(([id, label, panel]) => ({ id, label, panel: <p className={styles.meta}>{panel}</p> }))}
          />
          <LinkTabs
            label={t.tabs.routes}
            tabs={t.tabs.items.map(([id, label], i) => ({ href: `#${id}`, label, current: i === 0 }))}
          />
        </section>

        <section className={styles.spec}>
          <h2>{t.loading.title}</h2>
          <p>{t.loading.lead}</p>
          <div className={styles.row}>
            <Spinner />
            <span className={styles.meta}>{t.loading.saving}</span>
          </div>
          <div className={styles.stack} aria-busy="true">
            <Skeleton width="40%" />
            <Skeleton width="90%" />
            <Skeleton width="65%" />
          </div>
        </section>

        <section className={`${styles.spec} ${styles.wide}`}>
          <h2>{t.menu.title}</h2>
          <p>{t.menu.lead}</p>
          <div className={styles.row}>
            <ThemeSelect legend={t.menu.theme} labels={t.toolbar.themes} showLegend />
            <LocaleSelect
              label={t.menu.language}
              value={lang}
              options={[
                { locale: "es", label: "Español", href: ctx.href({ lang: "es" }) },
                { locale: "en", label: "English", href: ctx.href({ lang: "en" }) },
              ]}
            />
          </div>
          <div className={styles.menuDemo}>
            <UserMenu name={sample.viewer} role={t.menu.role}>
              <ThemeSelect legend={t.menu.theme} labels={t.toolbar.themes} showLegend />
              <LocaleSelect
                label={t.menu.language}
                value={lang}
                options={[
                  { locale: "es", label: "ES", href: ctx.href({ lang: "es" }) },
                  { locale: "en", label: "EN", href: ctx.href({ lang: "en" }) },
                ]}
              />
            </UserMenu>
          </div>
        </section>

        <section className={`${styles.spec} ${styles.full}`}>
          <h2>{t.logos.title}</h2>
          <p>{t.logos.lead}</p>
          <div className={styles.sizes}>
            {[96, 48, 28, 16].map((size) => (
              <figure key={size}>
                <Mark size={size} />
                {size}
              </figure>
            ))}
            <Lockup name="BubbleChat" markSize={28} />
          </div>
          <div>
            <p className={styles.stCap}>{t.logos.whiteLabel}</p>
            <div className={styles.row}>
              <Lockup name={sample.whiteLabel} markSize={24} logoUrl={sample.whiteLabelLogo} />
              <Lockup name={sample.whiteLabel} markSize={24} />
            </div>
          </div>
        </section>

        <section className={`${styles.spec} ${styles.full}`}>
          <h2>{t.contrast.title}</h2>
          <p>{t.contrast.lead}</p>
          <ContrastTable labels={t.contrast} accent={ctx.accent} decimal={lang === "es" ? "," : "."} />
        </section>
      </div>
    </GalleryFrame>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className={styles.sl}>{label}</span>
      {children}
    </>
  );
}
